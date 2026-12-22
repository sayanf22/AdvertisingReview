import { z } from "zod";

/** Emails are compared case-insensitively (users.email is citext) and trimmed. */
export function normalizeEmail(input: string): string {
  return input.trim().toLowerCase();
}

const emailSchema = z.email().max(254);

export function isEmail(input: string): boolean {
  return emailSchema.safeParse(input).success;
}
