import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { AwsClient } from "aws4fetch";
import { config, type Config } from "../config";

/**
 * Where uploaded images are kept (plan.md D1, D2). MEDIA_STORAGE picks the driver:
 *
 * - `local` (default): files in MEDIA_DIR, written to a temporary name and renamed into place;
 * - `r2`: objects in a private Cloudflare R2 bucket, reached over the S3 API with aws4fetch (SigV4).
 *   The bucket is never public: the app still serves every image at /media/{uuid}.webp with its own
 *   headers (src/app/media/[file]/route.ts).
 *
 * Both work on names only, and every name is checked against MEDIA_NAME (or TEMP_NAME on disk) before
 * a path or URL is built from it. Driver errors carry the operation and the HTTP status or error type,
 * never the URL, headers or response body: an S3 error body can contain the access key id.
 */

/** `{uuid}.webp`, or `{uuid}-320.webp` (the small copy of a dish photo); group 1 is the media id. */
export const MEDIA_NAME = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(-320)?\.webp$/;
/** A file being written on disk: `{uuid}.webp.tmp-{hex}` or `{uuid}-320.webp.tmp-{hex}`. */
export const TEMP_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(-320)?\.webp\.tmp-[0-9a-f]+$/;

export type StoredFile = { name: string; modifiedMs: number; temp: boolean };

export interface MediaStorage {
  readonly driver: "local" | "r2";
  put(name: string, data: Buffer): Promise<void>;
  /** The stored bytes, or null when there is no such file. */
  get(name: string): Promise<Buffer | null>;
  /** Deletes; a missing file is fine. */
  remove(name: string): Promise<void>;
  list(): AsyncIterable<StoredFile>;
}

function checkName(name: string, allowTemp = false) {
  if (!MEDIA_NAME.test(name) && !(allowTemp && TEMP_NAME.test(name))) throw new Error("media: bad name");
}

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

/** Files in `dir`, exactly as the uploads were stored before R2 existed. */
export function diskStorage(dir: string): MediaStorage {
  return {
    driver: "local",
    async put(name, data) {
      checkName(name);
      await mkdir(dir, { recursive: true });
      const file = path.join(dir, name);
      const temp = `${file}.tmp-${randomBytes(6).toString("hex")}`;
      await writeFile(temp, data, { flag: "wx", mode: 0o640 });
      try {
        await rename(temp, file);
      } catch (error) {
        await unlink(temp).catch(() => {});
        throw error;
      }
    },
    async get(name) {
      checkName(name);
      try {
        return await readFile(path.join(dir, name));
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },
    async remove(name) {
      checkName(name, true);
      await unlink(path.join(dir, name)).catch((error: unknown) => {
        if (!isMissing(error)) throw error;
      });
    },
    async *list() {
      let names: string[];
      try {
        names = await readdir(dir);
      } catch (error) {
        if (isMissing(error)) return;
        throw error;
      }
      for (const name of names) {
        const temp = TEMP_NAME.test(name);
        if (!temp && !MEDIA_NAME.test(name)) continue;
        const info = await stat(path.join(dir, name)).catch(() => null);
        if (info) yield { name, modifiedMs: info.mtimeMs, temp };
      }
    },
  };
}

export type R2Options = { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string; timeoutMs?: number };

/** Larger objects are refused on read; uploads are at most 2 MB. */
const MAX_OBJECT_BYTES = 8 * 1024 * 1024;

class StorageError extends Error {
  override name = "MediaStorageError";
}

/** Runs one request; anything but our own error becomes "{op} failed ({error type})". */
async function attempt<T>(op: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof StorageError) throw error;
    throw new StorageError(`media storage: ${op} failed (${error instanceof Error ? error.name : "unknown"})`);
  }
}

const statusError = (op: string, res: Response) => new StorageError(`media storage: ${op} failed (HTTP ${res.status})`);
const drain = (res: Response) => res.body?.cancel().catch(() => {});

const ENTITIES: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&amp;": "&" };
const unescapeXml = (text: string) => text.replace(/&(lt|gt|quot|apos|amp);/g, (m) => ENTITIES[m]);
const tag = (xml: string, name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml)?.[1];

/** A private R2 bucket over the S3 API (path-style URLs, SigV4 by aws4fetch). */
export function r2Storage(o: R2Options): MediaStorage {
  const client = new AwsClient({ accessKeyId: o.accessKeyId, secretAccessKey: o.secretAccessKey, service: "s3", region: "auto", retries: 2 });
  const timeout = o.timeoutMs ?? 10_000;
  const objectUrl = (name: string) => `${o.endpoint}/${o.bucket}/${name}`;
  const send = (url: string, init: RequestInit = {}) => client.fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });

  return {
    driver: "r2",
    async put(name, data) {
      checkName(name);
      await attempt("put", async () => {
        const res = await send(objectUrl(name), {
          method: "PUT",
          body: new Uint8Array(data),
          headers: { "content-type": "image/webp", "x-amz-content-sha256": createHash("sha256").update(data).digest("hex") },
        });
        await drain(res);
        if (res.status !== 200) throw statusError("put", res);
      });
    },
    async get(name) {
      checkName(name);
      return attempt("get", async () => {
        const res = await send(objectUrl(name));
        if (res.status === 404) {
          await drain(res);
          return null;
        }
        if (res.status !== 200) {
          await drain(res);
          throw statusError("get", res);
        }
        const tooBig = new StorageError("media storage: get failed (object too large)");
        if (Number(res.headers.get("content-length") ?? 0) > MAX_OBJECT_BYTES) {
          await drain(res);
          throw tooBig;
        }
        const data = Buffer.from(await res.arrayBuffer());
        if (data.length > MAX_OBJECT_BYTES) throw tooBig;
        return data;
      });
    },
    async remove(name) {
      checkName(name);
      await attempt("remove", async () => {
        const res = await send(objectUrl(name), { method: "DELETE" });
        await drain(res);
        if (res.status !== 200 && res.status !== 204 && res.status !== 404) throw statusError("remove", res);
      });
    },
    async *list() {
      let token: string | undefined;
      do {
        const query = `list-type=2&max-keys=1000${token ? `&continuation-token=${encodeURIComponent(token)}` : ""}`;
        const page = await attempt("list", async () => {
          const res = await send(`${o.endpoint}/${o.bucket}?${query}`);
          if (res.status !== 200) {
            await drain(res);
            throw statusError("list", res);
          }
          return res.text();
        });
        for (const block of page.match(/<Contents>[\s\S]*?<\/Contents>/g) ?? []) {
          const key = unescapeXml(tag(block, "Key") ?? "");
          if (!MEDIA_NAME.test(key)) continue;
          yield { name: key, modifiedMs: Date.parse(tag(block, "LastModified") ?? ""), temp: false };
        }
        const next = tag(page, "NextContinuationToken");
        token = tag(page, "IsTruncated") === "true" && next ? unescapeXml(next) : undefined;
      } while (token);
    },
  };
}

/** The R2 settings, or null unless all four values are set (config.ts refuses a partial set). */
export function r2Options(c: Config): R2Options | null {
  if (!c.R2_ACCOUNT_ID || !c.R2_ACCESS_KEY_ID || !c.R2_SECRET_ACCESS_KEY || !c.R2_BUCKET) return null;
  return {
    endpoint: c.R2_ENDPOINT ? new URL(c.R2_ENDPOINT).origin : `https://${c.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    bucket: c.R2_BUCKET,
    accessKeyId: c.R2_ACCESS_KEY_ID,
    secretAccessKey: c.R2_SECRET_ACCESS_KEY,
  };
}

let cached: MediaStorage | undefined;

/** The media store of this process, chosen by MEDIA_STORAGE. */
export function mediaStorage(): MediaStorage {
  if (!cached) {
    const c = config();
    const r2 = c.MEDIA_STORAGE === "r2" ? r2Options(c) : null;
    if (c.MEDIA_STORAGE === "r2" && !r2) throw new Error("media storage: MEDIA_STORAGE=r2 needs all four R2_ variables");
    cached = r2 ? r2Storage(r2) : diskStorage(path.resolve(c.MEDIA_DIR));
  }
  return cached;
}
let other: MediaStorage | null | undefined;
/**
 * The store MEDIA_STORAGE doesn't pick, when both exist (all four R2_ values set): MEDIA_DIR with
 * MEDIA_STORAGE=r2, the R2 bucket with MEDIA_STORAGE=local. After the switch to R2 (RUNBOOK step 19)
 * or a rollback it still holds copies, so clean-up and erasure delete there too. Null without R2.
 */
export function otherMediaStorage(): MediaStorage | null {
  if (other === undefined) {
    const c = config();
    const r2 = r2Options(c);
    other = !r2 ? null : c.MEDIA_STORAGE === "r2" ? diskStorage(path.resolve(c.MEDIA_DIR)) : r2Storage(r2);
  }
  return other;
}
