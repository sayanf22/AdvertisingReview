/**
 * A ZIP download from an owner route: attachment, never cached, never sniffed (the same headers as the
 * batch print file, src/app/api/owner/batches/[id]/print-file/route.ts).
 */
export function cardsFile(zip: Uint8Array, filename: string): Response {
  return new Response(new Uint8Array(zip), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(zip.length),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
