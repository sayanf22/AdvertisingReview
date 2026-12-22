import { and, asc, count, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { formatId } from "@/lib/codes";
import { audit } from "../audit";
import { config } from "../config";
import { withOwner, withSystem, type Tx } from "../db/context";
import { isUniqueViolation } from "../db/errors";
import { batches, claimTickets, printFiles, qrCodes } from "../db/schema";
import { log } from "../log";
import { batchCode, cardCodeHmac, newCardCode, newPublicId } from "./codes";
import { toCsv } from "./csv";
import { BATCH_GENERATE, BATCH_REISSUE, sendBatchJob } from "./jobs";
import { buildPrintFile, openPrintFile, printFileNames, sealPrintFile, type PrintCard } from "./print-file";
import type { CardStatus } from "./states";

/**
 * Batches and the one-time print file (plan section 7, D24).
 *
 *   owner creates a batch → worker `batch.generate`: random public ids + card codes, HMACs into
 *   qr_codes (status `generated`), the sealed print file into print_files, all in one transaction →
 *   owner downloads the print file once within 24 h (step-up) → the row is deleted and the cards
 *   become `in_stock` → only HMACs remain.
 *
 * Re-issue (lost print file) gives the batch's `generated` and `in_stock` cards new codes
 * (card_code_version + 1) and a new print file; sold cards keep theirs.
 */

export const BATCH_MAX = 5000;
export const PRINT_FILE_HOURS = 24;
const PREVIEW_LIST = 3;
const PREVIEW_DETAIL = 8;
const INSERT_CHUNK = 500;
/** Statuses that get new codes on re-issue. */
const REISSUABLE: CardStatus[] = ["generated", "in_stock"];

export { batchCode };

export type PrintFileState = "generating" | "ready" | "downloaded" | "expired" | "failed";
export type StatusCounts = Partial<Record<CardStatus, number>>;

type BatchRow = typeof batches.$inferSelect;

function printFileState(batch: Pick<BatchRow, "status" | "printFileDownloadedAt">, file: { expiresAt: Date } | undefined): PrintFileState {
  if (batch.status === "generating") return "generating";
  if (batch.status === "failed") return "failed";
  if (file && file.expiresAt.getTime() > Date.now()) return "ready";
  return batch.printFileDownloadedAt ? "downloaded" : "expired";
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
  return out;
}

async function previewIds(tx: Tx, batchIds: string[], perBatch: number): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (batchIds.length === 0) return out;
  const rows = await tx.execute<{ batch_id: string; public_id: string }>(sql`
    select batch_id, public_id from (
      select batch_id, public_id, row_number() over (partition by batch_id order by public_id) as rn
      from qr_codes where ${inArray(qrCodes.batchId, batchIds)}
    ) t where rn <= ${perBatch}`);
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
  printFile: { state: PrintFileState; expiresAt: Date | null; downloadedAt: Date | null };
  counts: StatusCounts;
  preview: string[];
};

async function summaries(tx: Tx, rows: BatchRow[], previewCount: number): Promise<BatchSummary[]> {
  const ids = rows.map((b) => b.id);
  const [counts, files] = await Promise.all([
    countsByBatch(tx, ids),
    ids.length ? tx.select({ batchId: printFiles.batchId, expiresAt: printFiles.expiresAt }).from(printFiles).where(inArray(printFiles.batchId, ids)) : [],
  ]);
  const preview = await previewIds(tx, ids, previewCount);
  const fileOf = new Map(files.map((f) => [f.batchId, f]));
  return rows.map((b) => {
    const file = fileOf.get(b.id);
    const state = printFileState(b, file);
    return {
      id: b.id,
      code: batchCode(b.seq),
      name: b.name,
      size: b.size,
      status: b.status,
      createdAt: b.createdAt,
      printFile: { state, expiresAt: state === "ready" ? file!.expiresAt : null, downloadedAt: b.printFileDownloadedAt },
      counts: counts.get(b.id) ?? {},
      preview: preview.get(b.id) ?? [],
    };
  });
}

/** Newest first; `limit` for the Overview's recent batches. */
export function listBatches(limit?: number): Promise<BatchSummary[]> {
  return withOwner(async (tx) => {
    const query = tx.select().from(batches).orderBy(desc(batches.seq));
    return summaries(tx, await (limit ? query.limit(limit) : query), PREVIEW_LIST);
  });
}

export function getBatch(id: string): Promise<BatchSummary | null> {
  return withOwner(async (tx) => {
    const rows = await tx.select().from(batches).where(eq(batches.id, id));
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
  await queueOrFail(BATCH_GENERATE, batch.id);
  return { id: batch.id, code: batchCode(batch.seq), status: "generating" as const };
}

async function queueOrFail(queue: typeof BATCH_GENERATE | typeof BATCH_REISSUE, batchId: string) {
  try {
    const jobId = await sendBatchJob(queue, { batchId });
    if (!jobId) throw new Error("job not queued");
  } catch (error) {
    await markBatchFailed(batchId);
    throw error;
  }
}

export type ReissueResult = { kind: "ok"; cards: number } | { kind: "not_found" } | { kind: "busy" } | { kind: "nothing" };

export async function reissueCodes(actor: Actor, batchId: string): Promise<ReissueResult> {
  const result = await withOwner(async (tx): Promise<ReissueResult> => {
    const [batch] = await tx.select().from(batches).where(eq(batches.id, batchId)).for("update");
    if (!batch) return { kind: "not_found" };
    if (batch.status === "generating") return { kind: "busy" };
    const [eligible] = await tx
      .select({ n: count() })
      .from(qrCodes)
      .where(and(eq(qrCodes.batchId, batchId), inArray(qrCodes.status, REISSUABLE)));
    const cards = Number(eligible?.n ?? 0);
    if (cards === 0) return { kind: "nothing" };
    // The old print file dies now; the new one is built by the worker.
    await tx.delete(printFiles).where(eq(printFiles.batchId, batchId));
    await tx.update(batches).set({ status: "generating", printFileDownloadedAt: null }).where(eq(batches.id, batchId));
    await audit(tx, { actorId: actor.ownerId, action: "batch.reissue_codes", target: `batch:${batchId}`, ip: actor.ip, meta: { cards } });
    return { kind: "ok", cards };
  });
  if (result.kind === "ok") await queueOrFail(BATCH_REISSUE, batchId);
  return result;
}

export type TakeResult =
  | { kind: "ok"; zip: Buffer; filename: string }
  | { kind: "not_found" }
  | { kind: "generating" }
  | { kind: "gone"; state: PrintFileState };

/**
 * The single download: decrypts, deletes the stored file, moves the batch's `generated` cards to
 * `in_stock` and audits it, in one transaction. A second call finds nothing.
 */
export function takePrintFile(actor: Actor, batchId: string): Promise<TakeResult> {
  return withOwner(async (tx): Promise<TakeResult> => {
    const [batch] = await tx.select().from(batches).where(eq(batches.id, batchId)).for("update");
    if (!batch) return { kind: "not_found" };
    if (batch.status === "generating") return { kind: "generating" };
    const [file] = await tx.select().from(printFiles).where(eq(printFiles.batchId, batchId)).for("update");
    if (!file || file.expiresAt.getTime() <= Date.now()) return { kind: "gone", state: printFileState(batch, undefined) };

    // Decrypt before deleting: a bad key fails the request and keeps the file.
    const zip = openPrintFile(batch.id, file.cardCodeVersion, file.ciphertext);
    await tx.delete(printFiles).where(eq(printFiles.id, file.id));
    await tx.update(batches).set({ printFileDownloadedAt: sql`now()` }).where(eq(batches.id, batchId));
    const moved = await tx
      .update(qrCodes)
      .set({ status: "in_stock" })
      .where(and(eq(qrCodes.batchId, batchId), eq(qrCodes.status, "generated")))
      .returning({ id: qrCodes.id });
    await audit(tx, { actorId: actor.ownerId, action: "batch.print_file", target: `batch:${batchId}`, ip: actor.ip, meta: { toStock: moved.length } });
    return { kind: "ok", zip, filename: printFileNames({ code: batchCode(batch.seq) }).zip };
  });
}

/** The shop's list: Printed ID, QR link, NFC link, status. Never any card code. */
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
      ...cards.map((c) => [formatId(c.publicId), `${origin}/q/${c.publicId}`, `${origin}/t/${c.publicId}`, c.status]),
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
async function freshPublicIds(size: number): Promise<string[]> {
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

const expiry = () => new Date(Date.now() + PRINT_FILE_HOURS * 3600_000);

export type JobOutcome = "done" | "skipped";

/** Worker `batch.generate`. Safe to retry: nothing is stored unless the whole batch is. */
export async function generateBatch(batchId: string): Promise<JobOutcome> {
  const [batch] = await withSystem((tx) => tx.select().from(batches).where(eq(batches.id, batchId)));
  if (!batch || batch.status !== "generating") return "skipped";
  const [existing] = await withSystem((tx) => tx.select({ n: count() }).from(qrCodes).where(eq(qrCodes.batchId, batchId)));
  if (Number(existing?.n ?? 0) > 0) return runReissue(batchId);

  for (let attempt = 1; attempt <= 3; attempt++) {
    const ids = await freshPublicIds(batch.size);
    const cards: PrintCard[] = ids.map((publicId) => ({ publicId, code: newCardCode() }));
    const started = Date.now();
    const zip = await buildPrintFile({ id: batch.id, code: batchCode(batch.seq), name: batch.name }, cards, config().APP_URL);
    const sealed = sealPrintFile(batch.id, 1, zip);
    const buildMs = Date.now() - started;
    try {
      const stored = await withSystem(async (tx) => {
        const [locked] = await tx.select({ status: batches.status }).from(batches).where(eq(batches.id, batchId)).for("update");
        if (locked?.status !== "generating") return false;
        for (let i = 0; i < cards.length; i += INSERT_CHUNK) {
          await tx.insert(qrCodes).values(
            cards.slice(i, i + INSERT_CHUNK).map((c) => ({
              publicId: c.publicId,
              batchId,
              status: "generated" as const,
              cardCodeHmac: cardCodeHmac(c.publicId, c.code),
              cardCodeVersion: 1,
            })),
          );
        }
        await tx.insert(printFiles).values({ batchId, ciphertext: sealed, cardCodeVersion: 1, expiresAt: expiry() });
        await tx.update(batches).set({ status: "ready" }).where(eq(batches.id, batchId));
        await audit(tx, { actorId: null, action: "batch.generated", target: `batch:${batchId}`, meta: { cards: cards.length, bytes: sealed.length, buildMs } });
        return true;
      });
      log.info("batch generated", { batchId, cards: cards.length, bytes: sealed.length, buildMs });
      return stored ? "done" : "skipped";
    } catch (error) {
      if (isUniqueViolation(error, "qr_codes_public_id_unique") && attempt < 3) continue;
      throw error;
    }
  }
  throw new Error("batch.generate: no free public ids");
}

/** Worker `batch.reissue` (and a `batch.generate` retry after its cards already exist). */
export async function runReissue(batchId: string): Promise<JobOutcome> {
  const [batch] = await withSystem((tx) => tx.select().from(batches).where(eq(batches.id, batchId)));
  if (!batch || batch.status !== "generating") return "skipped";
  const current = await withSystem((tx) =>
    tx
      .select({ id: qrCodes.id, publicId: qrCodes.publicId, version: qrCodes.cardCodeVersion })
      .from(qrCodes)
      .where(and(eq(qrCodes.batchId, batchId), inArray(qrCodes.status, REISSUABLE)))
      .orderBy(asc(qrCodes.publicId)),
  );
  if (current.length === 0) {
    await withSystem((tx) => tx.update(batches).set({ status: "ready" }).where(and(eq(batches.id, batchId), eq(batches.status, "generating"))));
    return "done";
  }
  const cards = current.map((c) => ({ ...c, code: newCardCode() }));
  const version = Math.max(...current.map((c) => c.version)) + 1;
  const started = Date.now();
  const zip = await buildPrintFile({ id: batch.id, code: batchCode(batch.seq), name: batch.name }, cards, config().APP_URL);
  const sealed = sealPrintFile(batch.id, version, zip);
  const buildMs = Date.now() - started;

  const stored = await withSystem(async (tx) => {
    const [locked] = await tx.select({ status: batches.status }).from(batches).where(eq(batches.id, batchId)).for("update");
    if (locked?.status !== "generating") return false;
    let changed = 0;
    for (let i = 0; i < cards.length; i += INSERT_CHUNK) {
      const chunk = cards.slice(i, i + INSERT_CHUNK);
      const values = sql.join(
        chunk.map((c) => sql`(${c.id}::uuid, ${cardCodeHmac(c.publicId, c.code)}::bytea, ${c.version}::int)`),
        sql`, `,
      );
      const res = await tx.execute(sql`
        update qr_codes q set card_code_hmac = v.h, card_code_version = v.ver + 1, updated_at = now()
        from (values ${values}) as v(id, h, ver)
        where q.id = v.id and q.card_code_version = v.ver
          and q.status in ('generated', 'in_stock')`);
      changed += res.rowCount ?? 0;
    }
    // A card sold while the file was being built keeps its printed code: start again.
    if (changed !== cards.length) throw new Error("batch.reissue: cards changed while building, retrying");
    await tx.delete(claimTickets).where(inArray(claimTickets.qrId, cards.map((c) => c.id)));
    await tx
      .insert(printFiles)
      .values({ batchId, ciphertext: sealed, cardCodeVersion: version, expiresAt: expiry() })
      .onConflictDoUpdate({ target: printFiles.batchId, set: { ciphertext: sealed, cardCodeVersion: version, expiresAt: expiry(), createdAt: sql`now()` } });
    await tx.update(batches).set({ status: "ready" }).where(eq(batches.id, batchId));
    await audit(tx, { actorId: null, action: "batch.codes_reissued", target: `batch:${batchId}`, meta: { cards: cards.length, version, buildMs } });
    return true;
  });
  log.info("batch codes re-issued", { batchId, cards: cards.length, buildMs });
  return stored ? "done" : "skipped";
}

/** Hourly: print files older than 24 h are deleted unread. */
export async function cleanupPrintFiles(): Promise<number> {
  return withSystem(async (tx) => {
    const gone = await tx.delete(printFiles).where(lte(printFiles.expiresAt, sql`now()`)).returning({ batchId: printFiles.batchId });
    for (const g of gone) await audit(tx, { actorId: null, action: "batch.print_file_expired", target: `batch:${g.batchId}` });
    return gone.length;
  });
}

/** Hourly: claim tickets past their 30 minutes. */
export async function cleanupClaimTickets(): Promise<number> {
  return withSystem(async (tx) => {
    const gone = await tx.delete(claimTickets).where(lte(claimTickets.expiresAt, sql`now()`)).returning({ qrId: claimTickets.qrId });
    return gone.length;
  });
}
