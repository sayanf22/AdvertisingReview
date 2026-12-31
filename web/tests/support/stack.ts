import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { runMigrations } from "../../src/server/db/migrate";
import { createTestDatabase, dropTestDatabase, setConsoleCaps, WEB_DIR, type TestDatabase } from "./pg-admin";
import { STUB_PORT, STUB_URL, HIBP_PATH, TURNSTILE_PATH, startStubServer, type StubServer } from "./stub-server";
import { testEnv } from "./test-env";

/**
 * The real app for API and browser tests (plan.md section 2 "Test stack"):
 *
 *   fresh database + per-run roles → migrations (dtt_migrator) → `next build` (skipped with
 *   SKIP_BUILD=1 when .next exists) → stub server (Turnstile + HIBP) on :3199 → `next start` on :3100
 *   and the pg-boss worker, both as dtt_app with APP_ENV=test, EMAIL_TRANSPORT=capture, TRUST_PROXY=1
 *   and Cloudflare's dummy Turnstile secret → teardown stops both and drops the database.
 *
 * Server and worker output goes to log files, which the tests scan for leaked secrets.
 */

export const APP_PORT = 3100;
export const APP_URL = `http://localhost:${APP_PORT}`;
const READY_TIMEOUT_MS = 90_000;

export type StackInfo = {
  db: TestDatabase;
  baseUrl: string;
  runDir: string;
  mailDir: string;
  serverLog: string;
  workerLog: string;
  /** The environment both processes run with (tests use the same secrets for fixtures). */
  env: Record<string, string>;
  startupMs: number;
};

export type Stack = StackInfo & { stop: () => Promise<void> };

function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

function killTree(child: ChildProcess | undefined) {
  if (!child?.pid || child.exitCode !== null) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
  }
}

function startProcess(args: string[], env: Record<string, string>, logFile: string): ChildProcess {
  const out = createWriteStream(logFile, { flags: "a" });
  const child: ChildProcess = spawn(process.execPath, args, {
    cwd: WEB_DIR,
    env: env as NodeJS.ProcessEnv,
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
    windowsHide: true,
  });
  child.stdout?.pipe(out);
  child.stderr?.pipe(out);
  return child;
}

async function waitFor(check: () => Promise<boolean>, what: string, child?: ChildProcess, logFile?: string) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) throw new Error(`${what} exited early (code ${child.exitCode}); see ${logFile}`);
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${what} did not become ready in ${READY_TIMEOUT_MS / 1000}s; see ${logFile}`);
}

const NEXT_BIN = path.join(WEB_DIR, "node_modules", "next", "dist", "bin", "next");

/** The environment `next build`, `next start` and the worker run with: this process's env plus the stack's. */
function appProcessEnv(env: Record<string, string>): Record<string, string> {
  const processEnv: Record<string, string> = {
    ...Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === "string")),
    ...env,
    NEXT_TELEMETRY_DISABLED: "1",
  };
  for (const key of ["MIGRATOR_DATABASE_URL", "PG_ADMIN_URL", "RESEND_API_KEY", "DEEPSEEK_API_KEY", "VITEST", "VITEST_POOL_ID", "VITEST_WORKER_ID"]) {
    if (!(key in env)) delete processEnv[key];
  }
  return processEnv;
}

function build(env: Record<string, string>, logFile: string) {
  if (process.env.SKIP_BUILD === "1" && existsSync(path.join(WEB_DIR, ".next", "BUILD_ID"))) return;
  const result = spawnSync(process.execPath, [NEXT_BIN, "build"], {
    cwd: WEB_DIR,
    env: env as NodeJS.ProcessEnv,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  writeFileSync(logFile, `${result.stdout ?? ""}\n${result.stderr ?? ""}`);
  if (result.status !== 0) throw new Error(`next build failed (exit ${result.status}); see ${logFile}`);
}

export async function startStack(): Promise<Stack> {
  const started = Date.now();
  for (const port of [APP_PORT, STUB_PORT]) {
    if (await portInUse(port)) throw new Error(`port ${port} is already in use; stop the other process first`);
  }

  const db = await createTestDatabase("dtt_test_api");
  const runDir = path.join(os.tmpdir(), "designtotap-tests", db.name);
  const mailDir = path.join(runDir, "mail");
  const mediaDir = path.join(runDir, "media");
  mkdirSync(mailDir, { recursive: true });
  mkdirSync(mediaDir, { recursive: true });
  const serverLog = path.join(runDir, "server.log");
  const workerLog = path.join(runDir, "worker.log");

  let stub: StubServer | undefined;
  let server: ChildProcess | undefined;
  let worker: ChildProcess | undefined;
  const stop = async () => {
    killTree(server);
    killTree(worker);
    await stub?.close();
    await dropTestDatabase(db).catch(() => {});
  };

  try {
    await runMigrations(db.migratorUrl);
    await setConsoleCaps(db.name, 1000, 1000);

    const env = testEnv({
      APP_ENV: "test",
      NODE_ENV: "production",
      APP_URL,
      APP_HOSTNAME: "localhost",
      NEXT_PUBLIC_APP_URL: APP_URL,
      BETTER_AUTH_URL: APP_URL,
      PORT: String(APP_PORT),
      DATABASE_URL: db.appUrl,
      MIGRATOR_DATABASE_URL: undefined,
      PG_ADMIN_URL: undefined,
      TRUST_PROXY: "1",
      EMAIL_TRANSPORT: "capture",
      EMAIL_CAPTURE_DIR: mailDir,
      MEDIA_DIR: mediaDir,
      TURNSTILE_SECRET: "1x0000000000000000000000000000000AA",
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
      TURNSTILE_SITEVERIFY_URL: `${STUB_URL}${TURNSTILE_PATH}`,
      HIBP_API_URL: `${STUB_URL}${HIBP_PATH}`,
      RESEND_API_KEY: undefined,
      DEEPSEEK_API_KEY: undefined,
    });
    const processEnv = appProcessEnv(env);

    build(processEnv, path.join(runDir, "build.log"));
    stub = await startStubServer();

    server = startProcess([NEXT_BIN, "start", "-p", String(APP_PORT), "-H", "127.0.0.1"], processEnv, serverLog);
    worker = startProcess(["--import", "tsx", path.join("src", "worker", "main.ts")], processEnv, workerLog);

    await waitFor(async () => (await fetch(`http://127.0.0.1:${APP_PORT}/api/auth/ok`)).ok, "next start", server, serverLog);
    await waitFor(async () => readFileSync(workerLog, "utf8").includes('"worker started"'), "worker", worker, workerLog);

    return { db, baseUrl: APP_URL, runDir, mailDir, serverLog, workerLog, env, startupMs: Date.now() - started, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/**
 * Another `next start` of the same build, database and environment on `port`, as a restarted web
 * process would be (fresh memory, same .next directory). Call from a test file; stop it when done.
 */
export async function startExtraServer(info: StackInfo, port: number): Promise<{ baseUrl: string; stop: () => void }> {
  if (await portInUse(port)) throw new Error(`port ${port} is already in use; stop the other process first`);
  const logFile = path.join(info.runDir, `server-${port}.log`);
  const child = startProcess([NEXT_BIN, "start", "-p", String(port), "-H", "127.0.0.1"], { ...appProcessEnv(info.env), PORT: String(port) }, logFile);
  try {
    await waitFor(async () => (await fetch(`http://127.0.0.1:${port}/api/auth/ok`)).ok, `next start on :${port}`, child, logFile);
  } catch (error) {
    killTree(child);
    throw error;
  }
  return { baseUrl: `http://localhost:${port}`, stop: () => killTree(child) };
}

/** Removes the run directory (logs, captured mail) after a successful run. */
export function cleanRunDir(info: Pick<StackInfo, "runDir">) {
  rmSync(info.runDir, { recursive: true, force: true });
}
