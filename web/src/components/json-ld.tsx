import { headers } from "next/headers";

/**
 * Structured data as a JSON-LD script (Next.js JSON-LD guide). Browsers never run a data block, so the
 * CSP doesn't apply to it; it still carries the request's nonce, so no CSP report or stricter policy can
 * ever flag it. `<` is escaped so a value can't close the script tag.
 */
export async function JsonLd({ data }: { data: object }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}
