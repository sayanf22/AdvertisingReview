import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import http from "node:http";

/**
 * In-memory stand-in for a Cloudflare R2 bucket (S3 API, path-style), so the R2 media driver is tested
 * without credentials or network. It checks AWS Signature V4 on its own with node:crypto (not with
 * aws4fetch, which the driver uses), so a signing mistake in the driver fails the tests.
 *
 * Routes: PUT, GET, HEAD and DELETE /{bucket}/{key}; GET /{bucket}?list-type=2 (ListObjectsV2 with
 * max-keys and continuation-token, at most `pageSize` keys a page). A bad key id or signature answers
 * 403 with an S3-style XML body that contains the key id it received, like the real service.
 */

export type StubObject = { data: Buffer; modified: Date; contentType: string };
export type S3Stub = {
  url: string;
  objects: Map<string, StubObject>;
  /** Requests received, signed or not. */
  requests: () => number;
  close: () => Promise<void>;
};

const sha256hex = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, text: string) => createHmac("sha256", key).update(text, "utf8").digest();
const rfc3986 = (text: string) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const xmlEscape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);

const AUTH = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/auto\/s3\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=([0-9a-f]{64})$/;

function xmlError(code: string, extra = "") {
  return `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code}</Message>${extra}</Error>`;
}

/** The next index is wrapped in characters that need XML escaping and URL encoding. */
const encodeToken = (index: number) => `p&${Buffer.from(String(index)).toString("base64")}`;
const decodeToken = (token: string) => Number(Buffer.from(token.slice(2), "base64").toString());

export async function startS3Stub(o: { accessKeyId: string; secretAccessKey: string; bucket: string; pageSize?: number }): Promise<S3Stub> {
  const pageSize = o.pageSize ?? 1000;
  const objects = new Map<string, StubObject>();
  let requests = 0;

  function verify(req: http.IncomingMessage, rawPath: string, rawQuery: string, body: Buffer): string | null {
    const match = AUTH.exec(String(req.headers.authorization ?? ""));
    if (!match) return "";
    const [, keyId, date, signedHeaders, signature] = match;
    if (keyId !== o.accessKeyId) return keyId!;
    const amzDate = String(req.headers["x-amz-date"] ?? "");
    const payload = String(req.headers["x-amz-content-sha256"] ?? "");
    if (!amzDate.startsWith(date!) || !payload) return keyId!;
    if (req.method === "PUT" && payload !== sha256hex(body)) return keyId!;

    const query = rawQuery
      ? rawQuery
          .split("&")
          .map((pair) => {
            const at = pair.indexOf("=");
            const [k, v] = at < 0 ? [pair, ""] : [pair.slice(0, at), pair.slice(at + 1)];
            return [rfc3986(decodeURIComponent(k)), rfc3986(decodeURIComponent(v))] as const;
          })
          .sort(([k1, v1], [k2, v2]) => (k1 < k2 ? -1 : k1 > k2 ? 1 : v1 < v2 ? -1 : v1 > v2 ? 1 : 0))
          .map(([k, v]) => `${k}=${v}`)
          .join("&")
      : "";
    const names = signedHeaders!.split(";");
    const headers = names.map((name) => `${name}:${String(req.headers[name] ?? "").trim().replace(/\s+/g, " ")}\n`).join("");
    const canonical = [req.method, rawPath, query, headers, signedHeaders, payload].join("\n");
    const scope = `${date}/auto/s3/aws4_request`;
    const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256hex(canonical)].join("\n");
    let key = hmac(`AWS4${o.secretAccessKey}`, date!);
    for (const part of ["auto", "s3", "aws4_request"]) key = hmac(key, part);
    const expected = Buffer.from(hmac(key, toSign).toString("hex"));
    const received = Buffer.from(signature!);
    return expected.length === received.length && timingSafeEqual(expected, received) ? null : keyId!;
  }

  function list(res: http.ServerResponse, params: URLSearchParams) {
    const keys = [...objects.keys()].sort();
    const max = Math.min(Number(params.get("max-keys") ?? 1000) || 1000, pageSize);
    const token = params.get("continuation-token");
    const start = token ? decodeToken(token) : 0;
    const page = keys.slice(start, start + max);
    const truncated = start + max < keys.length;
    const contents = page
      .map((key) => {
        const obj = objects.get(key)!;
        return `<Contents><Key>${xmlEscape(key)}</Key><LastModified>${obj.modified.toISOString()}</LastModified><Size>${obj.data.length}</Size><StorageClass>STANDARD</StorageClass></Contents>`;
      })
      .join("");
    const next = truncated ? `<NextContinuationToken>${xmlEscape(encodeToken(start + max))}</NextContinuationToken>` : "";
    const current = token ? `<ContinuationToken>${xmlEscape(token)}</ContinuationToken>` : "";
    res.writeHead(200, { "content-type": "application/xml" });
    res.end(
      `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${o.bucket}</Name><KeyCount>${page.length}</KeyCount><MaxKeys>${max}</MaxKeys><IsTruncated>${truncated}</IsTruncated>${current}${contents}${next}</ListBucketResult>`,
    );
  }

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      requests++;
      const body = Buffer.concat(chunks);
      const raw = req.url ?? "/";
      const q = raw.indexOf("?");
      const rawPath = q < 0 ? raw : raw.slice(0, q);
      const rawQuery = q < 0 ? "" : raw.slice(q + 1);

      const denied = verify(req, rawPath, rawQuery, body);
      if (denied !== null) {
        res.writeHead(403, { "content-type": "application/xml" });
        res.end(xmlError("SignatureDoesNotMatch", `<AWSAccessKeyId>${xmlEscape(denied)}</AWSAccessKeyId>`));
        return;
      }

      const [, bucket, ...rest] = decodeURIComponent(rawPath).split("/");
      if (bucket !== o.bucket) {
        res.writeHead(404, { "content-type": "application/xml" });
        res.end(xmlError("NoSuchBucket"));
        return;
      }
      const key = rest.join("/");
      if (!key) {
        const params = new URLSearchParams(rawQuery);
        if (req.method === "GET" && params.get("list-type") === "2") return list(res, params);
        res.writeHead(400, { "content-type": "application/xml" });
        res.end(xmlError("InvalidRequest"));
        return;
      }
      if (req.method === "PUT") {
        objects.set(key, { data: body, modified: new Date(), contentType: String(req.headers["content-type"] ?? "") });
        res.writeHead(200, { etag: `"${createHash("md5").update(body).digest("hex")}"` });
        res.end();
        return;
      }
      if (req.method === "DELETE") {
        objects.delete(key);
        res.writeHead(204).end();
        return;
      }
      if (req.method === "GET" || req.method === "HEAD") {
        const obj = objects.get(key);
        if (!obj) {
          res.writeHead(404, { "content-type": "application/xml" });
          res.end(req.method === "HEAD" ? undefined : xmlError("NoSuchKey"));
          return;
        }
        res.writeHead(200, { "content-type": obj.contentType, "content-length": String(obj.data.length), "last-modified": obj.modified.toUTCString() });
        res.end(req.method === "HEAD" ? undefined : obj.data);
        return;
      }
      res.writeHead(405).end();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}`,
    objects,
    requests: () => requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
