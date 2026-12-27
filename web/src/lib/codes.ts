import { brand } from "./brand";
import type { CodeStatus } from "./types";

/**
 * QR id and card-code helpers shared by the screens and the server (docs/qr-claim-implementation-plan.md
 * section 3). Ids and card codes are made on the server with a CSPRNG; card codes are stored only as
 * HMACs and exist in plain text only in the one-time print file.
 */

/** Crockford Base32: no I, L, O, U, so codes are easy to read and type. Shared with the server (src/server/crypto.ts). */
export const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const ID_LENGTH = 12;
/** Card code printed on the back of each card, shown as XXXX-XXXX (40 bits). */
export const CARD_CODE_LENGTH = 8;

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
 * an id. Shared by the server (scan routes, sell, owner APIs) and the screens.
 */
export function parsePublicId(input: string): string | null {
  if (typeof input !== "string" || input.length > 64) return null;
  const clean = normalizeCode(input.trim().replace(/^AR[-\s]/i, ""));
  if (clean.length === ID_LENGTH) return clean;
  // "AR7K3M9P2QXH4T": the prefix without its dash.
  if (clean.length === ID_LENGTH + 2 && clean.startsWith("AR")) return clean.slice(2);
  return null;
}

/** The canonical 8-character card code (`XXXX-XXXX`, spaces and look-alikes allowed), or `null`. */
export function parseCardCode(input: string): string | null {
  if (typeof input !== "string" || input.length > 32) return null;
  const clean = normalizeCode(input);
  return clean.length === CARD_CODE_LENGTH ? clean : null;
}

/** Printed form: AR-7K3M-9P2Q-XH4T */
export const formatId = (id: string) => `AR-${id.slice(0, 4)}-${id.slice(4, 8)}-${id.slice(8, 12)}`;
/** Printed form: XXXX-XXXX */
export const formatCardCode = (code: string) => (code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4, CARD_CODE_LENGTH)}` : code);

export const qrUrl = (id: string) => `${brand.url}/q/${id}`;
export const nfcUrl = (id: string) => `${brand.url}/t/${id}`;

export const statusLabel: Record<CodeStatus, string> = {
  generated: "Not in stock yet",
  in_stock: "In stock",
  sold: "Sold",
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
  in_stock: "On the shelf, ready to sell. Mark it sold at the counter.",
  sold: "Sold. The buyer can now set it up with the code under the scratch panel.",
  claim_pending: "The buyer sent their details. Approve or reject them in Users.",
  approved: "Approved. The buyer got a 6-digit code by email and hasn't entered it yet.",
  active: "Set up. Scanning it opens the shop's page.",
  held: "Blocked after too many wrong codes or a suspicious sign-up, or you deactivated it. Activate it after checking.",
  suspended: "You switched it off. The page is offline until you activate it.",
  retired: "Replaced by a new card. It never opens a page again.",
};
