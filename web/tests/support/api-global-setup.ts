import type { TestProject } from "vitest/node";
import { cleanRunDir, startStack } from "./stack";

/** vitest `api` project: one real app + worker + database for the whole run. */
export default async function setup(project: TestProject) {
  const stack = await startStack();
  const { stop, ...info } = stack;
  console.log(`[api stack] ready in ${(stack.startupMs / 1000).toFixed(1)}s (db ${stack.db.name}, logs ${stack.runDir})`);
  project.provide("stack", info);
  return async () => {
    await stop();
    if (process.env.KEEP_TEST_LOGS !== "1") cleanRunDir(info);
  };
}
