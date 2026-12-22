import { brand } from "./brand";
import type { Batch, CodeStatus, QrCode } from "./types";

/**
 * DEMO QR data, generated deterministically so screens are stable.
 * Production (docs/qr-claim-implementation-plan.md section 3): public IDs and card codes come from a
 * CSPRNG. Card codes are stored only as HMACs and exist in plain text only in the one-time print file.
 */
export const batches: Batch[] = [
  { id: "B-0003", name: "December launch", count: 48, createdAt: "2026-12-08" },
  { id: "B-0002", name: "Market pilot", count: 24, createdAt: "2026-12-02" },
  { id: "B-0001", name: "First test", count: 8, createdAt: "2026-11-28" },
];

/** Crockford Base32: no I, L, O, U, so codes are easy to read and type. Shared with the server (src/server/crypto.ts). */
export const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const ID_LENGTH = 12;
/** Card code printed on the back of each card, shown as XXXX-XXXX (40 bits). */
export const CARD_CODE_LENGTH = 8;
/** Demo data draws 10 characters per code after the ID; the card code is the first 8, so demo IDs stay the same. */
const SECRET_DRAW = 10;

function hash(str: string) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (next: () => number, n: number) => Array.from({ length: n }, () => ALPHABET[Math.floor(next() * 32)]).join("");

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

/** New random 6-digit approval code (CSPRNG, no modulo bias). Production does this on the server and stores only an HMAC. */
export function newApprovalCode() {
  const buf = new Uint32Array(1);
  let n = 0;
  do {
    crypto.getRandomValues(buf);
    n = buf[0]!;
  } while (n >= 4_294_000_000); // largest multiple of 1,000,000 below 2^32
  return String(n % 1_000_000).padStart(6, "0");
}

/** Which demo page owns which code: [batchId, index] */
const assignments: Record<string, [string, number]> = {
  "mehra-sweets": ["B-0001", 0],
  "urban-cuts": ["B-0001", 1],
  "green-leaf-cafe": ["B-0001", 2],
  "spice-route": ["B-0002", 0],
  "aarav-sen": ["B-0002", 1],
  "fitzone-gym": ["B-0002", 2],
  "car-tr01": ["B-0002", 3],
};

/** Demo stock states for codes that are not bound to a page. */
const fixed: Record<string, Record<number, CodeStatus>> = {
  "B-0003": { 0: "sold", 1: "sold", 2: "sold", 3: "claim_pending", 4: "held" },
  "B-0002": { 7: "retired", 8: "sold" },
};

export function codesForBatch(batch: Pick<Batch, "id" | "count">): QrCode[] {
  const next = rng(hash(batch.id));

  const list: QrCode[] = [];
  for (let i = 0; i < batch.count; i++) {
    const id = pick(next, ID_LENGTH);
    const cardCode = pick(next, SECRET_DRAW).slice(0, CARD_CODE_LENGTH);
    const owner = Object.entries(assignments).find(([, [b, idx]]) => b === batch.id && idx === i)?.[0];
    const status: CodeStatus = owner ? "active" : (fixed[batch.id]?.[i] ?? "in_stock");
    list.push({ id, batchId: batch.id, status, businessSlug: owner, cardCode });
  }
  return list;
}

export const allCodes: QrCode[] = batches.flatMap((b) => codesForBatch(b));

export function getCode(id: string) {
  const clean = normalizeCode(id.replace(/^AR-?/i, ""));
  return allCodes.find((c) => c.id === clean);
}

export function getBatch(id: string) {
  return batches.find((b) => b.id === id);
}

export function codeForBusiness(slug: string) {
  return allCodes.find((c) => c.businessSlug === slug);
}

/** A sold, unclaimed code used by the "Set up your QR" demo links. */
export const demoCode = allCodes.find((c) => c.batchId === "B-0003" && c.status === "sold")!;
/** An unsold code, to show what a passer-by sees. */
export const demoInStock = allCodes.find((c) => c.batchId === "B-0003" && c.status === "in_stock")!;

export const qrUrl = (id: string) => `${brand.url}/q/${id}`;
export const nfcUrl = (id: string) => `${brand.url}/t/${id}`;

export const statusLabel: Record<CodeStatus, string> = {
  in_stock: "In stock",
  sold: "Sold",
  claim_pending: "Waiting approval",
  approved: "Approved",
  active: "Active",
  held: "On hold",
  retired: "Retired",
};
