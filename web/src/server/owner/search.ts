/**
 * Search helpers for the owner lists (Users, Codes, Live pages). The account's email is its main ID;
 * the owner can also find a shop by phone number or name (FEAT-0).
 */

/** `%text%` for ILIKE, with the LIKE wildcards in the text escaped. */
export const likeEscape = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * A LIKE pattern for a typed phone number ("98765 43210", "+91-98765-43210", "098765…"), matched
 * against the stored E.164 form (+919876543210). `null` when the text isn't a phone number (4 to 15
 * digits after dropping spaces, dashes, dots and brackets).
 */
export function phonePattern(needle: string): string | null {
  const compact = needle.replace(/[\s().-]/g, "");
  if (!/^\+?\d{4,15}$/.test(compact)) return null;
  const digits = compact.replace(/^\+/, "").replace(/^0+/, "");
  return digits.length >= 4 ? `%${digits}%` : null;
}
