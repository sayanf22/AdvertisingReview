import type { TestDatabase } from "./pg-admin";

declare module "vitest" {
  interface ProvidedContext {
    db: TestDatabase;
  }
}
