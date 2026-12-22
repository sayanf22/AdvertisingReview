import { inject } from "vitest";

// Test files talk to the same database with the same secrets as the running app (fixtures compute
// HMACs and encrypt TOTP secrets exactly like the server).
const stack = inject("stack");
for (const [key, value] of Object.entries(stack.env)) process.env[key] = value;
process.env.DATABASE_URL = stack.db.appUrl;
