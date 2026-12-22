/**
 * Runs once when the Next.js server starts (not during `next build`, which has no secrets).
 * A bad environment stops the server before it accepts requests (plan.md D5).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { config } = await import("./server/config");
  config();
}
