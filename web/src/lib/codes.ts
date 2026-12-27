import { brand } from "./brand";
import type { CodeStatus } from "./types";

/**
 * QR id helpers shared by the screens and the server (docs/qr-claim-implementation-plan.md section 3).
 * Ids are made on the server with a CSPRNG. Cards have no secret card code: a card in stock opens the
 * sign-up form, and the owner approves each request after checking the person.
 */

/** Crockford Base32: no I, L, O, U, so codes are easy to read and type. Shared with the server (src/server/crypto.ts). */
export const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const ID_LENGTH = 12;

/** Uppercase, drop separators, map look-alikes (I/L→1, O→0) and drop anything outside the alphabet. */
export function normalizeCode(input: string) {
  return input
    .toUpperCase()
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0")
    .replace(/[^0-9A-HJKMNP-TV-Z]/g, "");
}

/**
 * The canonical 12-character QR id from what a person typed or a scanner read: the printed form
 * (`AR-7K3M-9P2Q-XH4T`), lowercase, spaces and dashes, Crockford look-alikes. `null` when it can't be
 * an id. Shared by the server (scan routes, sign-up, owner APIs) and the screens.
 */
export function parsePublicId(input: string): string | null {
  if (typeof input !== "string" || input.length > 64) return null;
  const clean = normalizeCode(input.trim().replace(/^AR[-\s]/i, ""));
  if (clean.length === ID_LENGTH) return clean;
  // "AR7K3M9P2QXH4T": the prefix without its dash.
  if (clean.length === ID_LENGTH + 2 && clean.startsWith("AR")) return clean.slice(2);
  return null;
}

/** Printed form: AR-7K3M-9P2Q-XH4T */
export const formatId = (id: string) => `AR-${id.slice(0, 4)}-${id.slice(4, 8)}-${id.slice(8, 12)}`;

export const qrUrl = (id: string) => `${brand.url}/q/${id}`;
export const nfcUrl = (id: string) => `${brand.url}/t/${id}`;

/**
 * What a card or shop is called in the console: the business name, or the person's name for a
 * personal page (or when no business name was given).
 */
export function displayName(p: { kind?: string | null; name: string; businessName?: string | null }): string {
  const business = p.businessName?.trim();
  return p.kind === "personal" || !business ? p.name : business;
}

/** `sold` is legacy (cards sold before the sale step was removed) and reads like `in_stock`. */
export const statusLabel: Record<CodeStatus, string> = {
  generated: "Not in stock yet",
  in_stock: "In stock",
  sold: "In stock",
  claim_pending: "Waiting approval",
  approved: "Code sent",
  active: "Active",
  held: "On hold",
  suspended: "Deactivated",
  retired: "Replaced",
};

/** One plain sentence per status, for the console's status help. */
export const statusMeaning: Record<CodeStatus, string> = {
  generated: "Made, not on the shelf yet. Download the print file, print the cards, then mark the batch in stock.",
  in_stock: "Ready. Whoever has the card can scan it and send a sign-up request for you to approve.",
  sold: "Ready. Whoever has the card can scan it and send a sign-up request for you to approve.",
  claim_pending: "Someone sent their name, phone and email. Check them, then approve or reject in Users.",
  approved: "Approved. They got a 6-digit code by email and haven't entered it yet.",
  active: "Set up. Scanning it opens the shop's page.",
  held: "Blocked after too many sign-up requests or a suspicious one, or you deactivated it. Activate it after checking.",
  suspended: "You switched it off. The page is offline until you activate it.",
  retired: "Replaced by a new card. It never opens a page again.",
};
