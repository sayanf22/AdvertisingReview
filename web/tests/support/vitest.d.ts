import type { TestDatabase } from "./pg-admin";
import type { StackInfo } from "./stack";

declare module "vitest" {
  interface ProvidedContext {
    db: TestDatabase;
    stack: StackInfo;
  }
}
