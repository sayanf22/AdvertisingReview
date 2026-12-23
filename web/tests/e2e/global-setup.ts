import { spawn } from "node:child_process";
import path from "node:path";
import type { StackInfo } from "../support/stack";

/**
 * Starts the test stack (tests/support/stack.ts) in a child process run with tsx, because the stack
 * and the server code it migrates with are ES modules that Playwright's CommonJS loader can't run.
 * The child sends the stack info back over IPC; tests read it from DTT_E2E_STACK. Teardown asks the
 * child to stop the app and the worker and drop the database.
 */
export default async function globalSetup() {
  const webDir = path.resolve(__dirname, "..", "..");
  const started = Date.now();
  const child = spawn(process.execPath, ["--import", "tsx", path.join("tests", "e2e", "support", "stack-process.ts")], {
    cwd: webDir,
    env: process.env,
    stdio: ["ignore", "inherit", "inherit", "ipc"],
    windowsHide: true,
  });

  const info = await new Promise<StackInfo>((resolve, reject) => {
    child.on("message", (message: { type?: string; info?: StackInfo; error?: string }) => {
      if (message.type === "ready" && message.info) resolve(message.info);
      if (message.type === "error") reject(new Error(`test stack failed: ${message.error}`));
    });
    child.once("exit", (code) => reject(new Error(`test stack exited early (code ${code})`)));
  });

  process.env.DTT_E2E_STACK = JSON.stringify(info);
  console.log(`[e2e stack] ready in ${((Date.now() - started) / 1000).toFixed(1)}s (db ${info.db.name}, logs ${info.runDir})`);

  return async () => {
    if (child.exitCode !== null) return;
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.send("stop");
    await exited;
  };
}
