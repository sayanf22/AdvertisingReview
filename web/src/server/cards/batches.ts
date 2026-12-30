import { and, asc, count, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { formatId } from "@/lib/codes";
import { audit } from "../audit";
import { config } from "../config";
import { withOwner, withSystem, type Tx } from "../db/context";
import { isUniqueViolation } from "../db/errors";
import { batches, claimTickets, printFiles, qrCodes } from "../db/schema";
import { LIMITS } from "../limits";
import { log } from "../log";
import { limiter } from "../ratelimit";
import { batchCode, newPublicId } from "./codes";
import { toCsv } from "./csv";
import { BATCH_GENERATE, sendBatchJob } from "./jobs";
import { buildPrintFile, printFileNames } from "./print-file";
import { foldLegacySold, type CardStatus } from "./states";

/**
 * Batches and the print file (plan section 7; FEAT-0).
 *
 *   owner creates a batch (step-up) → worker `batch.generate`: random public ids into qr_codes
 *   (status `generated`), in one transaction → owner downloads the print file and prints the cards →
 *   owner marks the batch in stock → anyone holding one of those cards can send a sign-up request.
 *
 * Cards have no card code, so the print file holds nothing secret: it is built on request from the
 * batch's ids, never stored, and can be downloaded again (owner session, rate limited, audited).
 */

export const BATCH_MAX = 5000;
const PREVIEW_LIST = 3;
const PREVIEW_DETAIL = 8;
const INSERT_CHUNK = 500;

export { batchCode };

/** `ready`: not downloaded yet; `downloaded`: downloaded at least once (it can be downloaded again). */
export type PrintFileState = "generating" | "ready" | "downloaded" | "failed";
export type StatusCounts = Partial<Record<CardStatus, number>>;

type BatchRow = typeof batches.$inferSelect;

function printFileState(batch: Pick<BatchRow, "status" | "printFileDownloadedAt">): PrintFileState {
  if (batch.status === "generating") return "generating";
  if (batch.status === "failed") return "failed";
  return batch.printFileDownloadedAt ? "downloaded" : "ready";
}

/* ------------------------------------------------------------------------------------------------ */
/* Owner reads                                                                                        */
/* ------------------------------------------------------------------------------------------------ */

async function countsByBatch(tx: Tx, batchIds: string[]): Promise<Map<string, StatusCounts>> {
  const out = new Map<string, StatusCounts>();
  if (batchIds.length === 0) return out;
  const rows = await tx
    .select({ batchId: qrCodes.batchId, status: qrCodes.status, n: count() })
    .from(qrCodes)
    .where(inArray(qrCodes.batchId, batchIds))
    .groupBy(qrCodes.batchId, qrCodes.status);
  for (const r of rows) {
    const counts = out.get(r.batchId) ?? {};
    counts[r.status] = Number(r.n);
    out.set(r.batchId, counts);
  }
  for (const counts of out.values()) foldLegacySold(counts);
  return out;
}

async function previewIds(tx: Tx, batchIds: string[], perBatch: number): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (batchIds.length === 0) return out;
  // Per batch, the first ids straight from qr_codes_batch_public_idx (no sort of the whole batch).
  const ids = sql.join(
    batchIds.map((id) => sql`${id}`),
    sql`, `,
  );
  const rows = await tx.execute<{ batch_id: string; public_id: string }>(sql`
    select b.id as batch_id, x.public_id
    from unnest(array[${ids}]::uuid[]) as b(id)
    cross join lateral (
      select q.public_id from qr_codes q where q.batch_id = b.id order by q.public_id limit ${perBatch}
    ) x
    order by b.id, x.public_id`);
  for (const r of rows.rows) out.set(r.batch_id, [...(out.get(r.batch_id) ?? []), r.public_id]);
  return out;
}

export type BatchSummary = {
  id: string;
  code: string;
  name: string;
  size: number;
  status: BatchRow["status"];
  createdAt: Date;
  printFile: { state: PrintFileState; downloadedAt: Date | null };
  counts: StatusCounts;
  preview: string[];
};

async function summaries(tx: Tx, rows: BatchRow[], previewCount: number): Promise<BatchSummary[]> {
  const ids = rows.map((b) => b.id);
  const [counts, preview] = await Promise.all([countsByBatch(tx, ids), previewIds(tx, ids, previewCount)]);
  return rows.map((b) => ({
    id: b.id,
    code: batchCode(b.seq),
    name: b.name,
    size: b.size,
    status: b.status,
    createdAt: b.createdAt,
    printFile: { state: printFileState(b), downloadedAt: b.printFileDownloadedAt },
    counts: counts.get(b.id) ?? {},
    preview: preview.get(b.id) ?? [],
  }));
}

/**
 * Newest first; `limit` for the Overview's recent batches. Batches made by "More cards for this shop"
 * (`issued_for` set) are not listed: their cards belong to that shop from the start.
 */
export function listBatches(limit?: number): Promise<BatchSummary[]> {
  return withOwner(async (tx) => {
    const query = tx.select().from(batches).where(isNull(batches.issuedFor)).orderBy(desc(batches.seq));
    return summaries(tx, await (limit ? query.limit(limit) : query), PREVIEW_LIST);
  });
}

export function getBatch(id: string): Promise<BatchSummary | null> {
  return withOwner(async (tx) => {
    const rows = await tx.select().from(batches).where(and(eq(batches.id, id), isNull(batches.issuedFor)));
    if (rows.length === 0) return null;
    return (await summaries(tx, rows, PREVIEW_DETAIL))[0]!;
  });
}

/* ------------------------------------------------------------------------------------------------ */
/* Owner actions                                                                                      */
/* ------------------------------------------------------------------------------------------------ */

export type Actor = { ownerId: string; ip: string };

export async function createBatch(actor: Actor, input: { name: string; size: number }) {
  const batch = await withOwner(async (tx) => {
    const [row] = await tx.insert(batches).values({ name: input.name, size: input.size, createdBy: actor.ownerId, status: "generating" }).returning();
    await audit(tx, { actorId: actor.ownerId, action: "batch.create", target: `batch:${row!.id}`, ip: actor.ip, meta: { size: input.size, name: input.name } });
    return row!;
  });
  await queueOrFail(batch.id);
  return { id: batch.id, code: batchCode(batch.seq), status: "generating" as const };
}

async function queueOrFail(batchId: string) {
  try {
    const jobId = await sendBatchJob(BATCH_GENERATE, { batchId });
    if (!jobId) throw new Error("job not queued");
  } catch (error) {
    await markBatchFailed(batchId);
    throw error;
  }
}

export type PrintResult =
  | { kind: "ok"; zip: Uint8Array; filename: string }
  | { kind: "not_found" }
  | { kind: "generating" }
  | { kind: "failed" }
  | { kind: "limited"; retryAfter: number };

/**
 * The printed cards have arrived: the batch's waiting (`generated`) cards go In stock, ready to be
 * set up. Only after the print file was downloaded at least once. Audited.
 */
export function stockBatch(actor: Actor, batchId: string): Promise<{ kind: "ok"; cards: number } | { kind: "not_found" } | { kind: "state"; error: string }> {
  return withOwner(async (tx) => {
    const [batch] = await tx.select().from(batches).where(eq(batches.id, batchId)).for("update");
    if (!batch) return { kind: "not_found" } as const;
    if (!batch.printFileDownloadedAt) return { kind: "state", error: "Download the print file and print the cards first." } as const;
    const moved = await tx
      .update(qrCodes)
      .set({ status: "in_stock" })
      .where(and(eq(qrCodes.batchId, batchId), eq(qrCodes.status, "generated")))
      .returning({ id: qrCodes.id });
    if (moved.length === 0) return { kind: "state", error: "This batch is already in stock." } as const;
    await audit(tx, { actorId: actor.ownerId, action: "batch.stock", target: `batch:${batchId}`, ip: actor.ip, meta: { cards: moved.length } });
    return { kind: "ok", cards: moved.length } as const;
  });
}

/**
 * The print file for every card of the batch (ids and links only, nothing secret), built now. The
 * first download is recorded (the batch can then go in stock); every download is audited. Limited
 * per owner, because a 5,000-card PDF takes a few seconds of CPU.
 */
export async function printBatch(actor: Actor, batchId: string): Promise<PrintResult> {
  const [batch] = await withOwner((tx) => tx.select().from(batches).where(eq(batches.id, batchId)));
  if (!batch) return { kind: "not_found" };
  if (batch.status === "generating") return { kind: "generating" };
  if (batch.status === "failed") return { kind: "failed" };
  const allowed = await limiter("print_file_owner_1h", LIMITS.printFile.perOwnerHour).consume(actor.ownerId);
  if (!allowed.allowed) return { kind: "limited", retryAfter: allowed.retryAfter };

  const cards = await withOwner((tx) => tx.select({ publicId: qrCodes.publicId }).from(qrCodes).where(eq(qrCodes.batchId, batchId)).orderBy(asc(qrCodes.publicId)));
  const zip = await buildPrintFile({ id: batch.id, code: batchCode(batch.seq), name: batch.name }, cards, config().APP_URL);
  await withOwner(async (tx) => {
    await tx
      .update(batches)
      .set({ printFileDownloadedAt: sql`coalesce(${batches.printFileDownloadedAt}, now())` })
      .where(eq(batches.id, batchId));
    await audit(tx, { actorId: actor.ownerId, action: "batch.print_file", target: `batch:${batchId}`, ip: actor.ip, meta: { cards: cards.length } });
  });
  return { kind: "ok", zip, filename: printFileNames({ code: batchCode(batch.seq) }).zip };
}

/** The shop's list: Printed ID, QR link, NFC link, status. */
export function exportBatch(actor: Actor, batchId: string): Promise<{ filename: string; csv: string } | null> {
  return withOwner(async (tx) => {
    const [batch] = await tx.select().from(batches).where(eq(batches.id, batchId));
    if (!batch) return null;
    const cards = await tx
      .select({ publicId: qrCodes.publicId, status: qrCodes.status })
      .from(qrCodes)
      .where(eq(qrCodes.batchId, batchId))
      .orderBy(asc(qrCodes.publicId));
    const origin = new URL(config().APP_URL).origin;
    const csv = toCsv([
      ["Printed ID", "QR link", "NFC link", "Status"],
      // `sold` is legacy and means in stock.
      ...cards.map((c) => [formatId(c.publicId), `${origin}/q/${c.publicId}`, `${origin}/t/${c.publicId}`, c.status === "sold" ? "in_stock" : c.status]),
    ]);
    await audit(tx, { actorId: actor.ownerId, action: "batch.export", target: `batch:${batchId}`, ip: actor.ip, meta: { cards: cards.length } });
    return { filename: `${batchCode(batch.seq)}-codes.csv`, csv };
  });
}

/* ------------------------------------------------------------------------------------------------ */
/* Worker jobs                                                                                        */
/* ------------------------------------------------------------------------------------------------ */

export async function markBatchFailed(batchId: string) {
  await withSystem(async (tx) => {
    const updated = await tx
      .update(batches)
      .set({ status: "failed" })
      .where(and(eq(batches.id, batchId), eq(batches.status, "generating")))
      .returning({ id: batches.id });
    if (updated.length) await audit(tx, { actorId: null, action: "batch.failed", target: `batch:${batchId}` });
  });
}

/** `size` new public ids that exist nowhere yet (collisions are retried; at 60 bits they never happen). */
export async function freshPublicIds(size: number): Promise<string[]> {
  const ids = new Set<string>();
  while (ids.size < size) {
    const wanted = new Set<string>();
    while (wanted.size < size - ids.size) {
      const id = newPublicId();
      if (!ids.has(id)) wanted.add(id);
    }
    const list = [...wanted];
    const taken = new Set<string>();
    for (let i = 0; i < list.length; i += 1000) {
      const rows = await withSystem((tx) =>
        tx.select({ publicId: qrCodes.publicId }).from(qrCodes).where(inArray(qrCodes.publicId, list.slice(i, i + 1000))),
      );
      for (const r of rows) taken.add(r.publicId);
    }
    for (const id of list) if (!taken.has(id)) ids.add(id);
  }
  return [...ids];
}

export type JobOutcome = "done" | "skipped";

/** Worker `batch.generate`. Safe to retry: nothing is stored unless the whole batch is. */
export async function generateBatch(batchId: string): Promise<JobOutcome> {
  const [batch] = await withSystem((tx) => tx.select().from(batches).where(eq(batches.id, batchId)));
  if (!batch || batch.status !== "generating") return "skipped";

  for (let attempt = 1; attempt <= 3; attempt++) {
    const ids = await freshPublicIds(batch.size);
    try {
      const stored = await withSystem(async (tx) => {
        const [locked] = await tx.select({ status: batches.status }).from(batches).where(eq(batches.id, batchId)).for("update");
        if (locked?.status !== "generating") return false;
        // A retry after an attempt that stored the cards but not the status: just finish it.
        const [existing] = await tx.select({ n: count() }).from(qrCodes).where(eq(qrCodes.batchId, batchId));
        if (Number(existing?.n ?? 0) === 0) {
          for (let i = 0; i < ids.length; i += INSERT_CHUNK) {
            await tx.insert(qrCodes).values(ids.slice(i, i + INSERT_CHUNK).map((publicId) => ({ publicId, batchId, status: "generated" as const })));
          }
        }
        await tx.update(batches).set({ status: "ready" }).where(eq(batches.id, batchId));
        await audit(tx, { actorId: null, action: "batch.generated", target: `batch:${batchId}`, meta: { cards: ids.length } });
        return true;
      });
      log.info("batch generated", { batchId, cards: ids.length });
      return stored ? "done" : "skipped";
    } catch (error) {
      if (isUniqueViolation(error, "qr_codes_public_id_unique") && attempt < 3) continue;
      throw error;
    }
  }
  throw new Error("batch.generate: no free public ids");
}

/** Hourly: stored print files from before FEAT-0 (none are made any more) are deleted after their 24 h. */
export async function cleanupPrintFiles(): Promise<number> {
  return withSystem(async (tx) => {
    const gone = await tx.delete(printFiles).where(lte(printFiles.expiresAt, sql`now()`)).returning({ batchId: printFiles.batchId });
    for (const g of gone) await audit(tx, { actorId: null, action: "batch.print_file_expired", target: `batch:${g.batchId}` });
    return gone.length;
  });
}

/** Hourly: claim tickets from before FEAT-0 (none are made any more) past their 30 minutes. */
export async function cleanupClaimTickets(): Promise<number> {
  return withSystem(async (tx) => {
    const gone = await tx.delete(claimTickets).where(lte(claimTickets.expiresAt, sql`now()`)).returning({ qrId: claimTickets.qrId });
    return gone.length;
  });
}
