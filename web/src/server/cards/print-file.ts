import { deflateSync } from "node:zlib";
import { strToU8, zipSync } from "fflate";
import { PDFDocument, type PDFFont, PDFName, StandardFonts } from "pdf-lib";
import QRCode from "qrcode";
import { brand } from "@/lib/brand";
import { formatCardCode, formatId } from "@/lib/codes";
import { decrypt, encrypt, printFileKey } from "../crypto";
import { toCsv } from "./csv";

/**
 * The one-time print file (plan sections 2, 3.3, 3.4, 7; D24): a ZIP with
 *
 *   B-0001-cards.pdf  one page per card side at card size (CR80, 85.6 × 54 mm), front then back:
 *                     front = vector QR (error correction Q, 4-module quiet zone) + AR-XXXX-XXXX-XXXX
 *                     + domain; back = card code for the scratch-off panel + "Don't buy if the panel is
 *                     scratched" + the printed id (so fronts and backs can be matched).
 *   B-0001-codes.csv  Printed ID, QR link, NFC link, Card code.
 *
 * This is the only place plain card codes ever exist. The ZIP is sealed with AES-256-GCM
 * (PRINT_FILE_KEY, AAD = batch id + code version) before it is stored, and deleted on download or
 * after 24 hours.
 *
 * QR modules are written as raw PDF rectangles (one `re` per horizontal run of dark modules) into a
 * deflated content stream: a 5,000-card batch stays a few MB and builds in seconds.
 */

export type PrintCard = { publicId: string; code: string };
export type PrintBatch = { id: string; code: string; name: string };

const MM = 72 / 25.4;
const CARD_W = 85.6 * MM;
const CARD_H = 54 * MM;
/** QR block including the quiet zone. The modules alone are about 32 mm (plan: at least 2.5 cm). */
const QR_BLOCK = 40 * MM;
const QUIET = 4;

const pt = (n: number) => n.toFixed(2);

/** Content-stream operators that paint the QR for `text` into a `size` square at (x, y). */
export function qrOperators(text: string, x: number, y: number, size: number): string {
  const qr = QRCode.create(text, { errorCorrectionLevel: "Q" });
  const n = qr.modules.size;
  const data = qr.modules.data;
  const total = n + 2 * QUIET;
  const m = size / total;
  // Rows overlap by a hair so no viewer or RIP shows a seam between them.
  const h = pt(m + 0.02);
  const parts = ["q", "0 0 0 rg"];
  for (let r = 0; r < n; r++) {
    const ry = pt(y + (total - QUIET - r - 1) * m);
    let c = 0;
    while (c < n) {
      if (!data[r * n + c]) {
        c++;
        continue;
      }
      let end = c;
      while (end < n && data[r * n + end]) end++;
      parts.push(`${pt(x + (QUIET + c) * m)} ${ry} ${pt((end - c) * m)} ${h} re`);
      c = end;
    }
  }
  parts.push("f", "Q", "");
  return parts.join("\n");
}

/** The three standard fonts (not embedded: every PDF reader and RIP has them), by resource name. */
type FontKey = "F1" | "F2" | "F3";
type Fonts = Record<FontKey, PDFFont>;

/** A PDF literal string. Only ASCII reaches here (ids, codes, fixed copy, the domain). */
const literal = (text: string) => `(${text.replace(/[^\x20-\x7e]/g, "?").replace(/([\\()])/g, "\\$1")})`;

/** Raw text operators (one BT/ET block); `centre` centres the line on the card. */
function text(fonts: Fonts, font: FontKey, size: number, x: number | "centre", y: number, value: string, grey = false): string {
  const left = x === "centre" ? (CARD_W - fonts[font].widthOfTextAtSize(value, size)) / 2 : x;
  const colour = grey ? `${GREY_RG} rg` : "0 0 0 rg";
  return `BT ${colour} /${font} ${size} Tf ${pt(left)} ${pt(y)} Td ${literal(value)} Tj ET`;
}

const GREY_RG = "0.35 0.35 0.35";

/** One page with a single deflated content stream (node:zlib is several times faster than pdf-lib's own). */
function addPage(doc: PDFDocument, fonts: Fonts, content: string) {
  const page = doc.addPage([CARD_W, CARD_H]);
  for (const key of Object.keys(fonts) as FontKey[]) page.node.setFontDictionary(PDFName.of(key), fonts[key].ref);
  const stream = doc.context.stream(deflateSync(content), { Filter: "FlateDecode" });
  page.node.addContentStream(doc.context.register(stream));
}

function front(fonts: Fonts, card: PrintCard, links: Links, domain: string): string {
  const qrX = 3 * MM;
  const qrY = (CARD_H - QR_BLOCK) / 2;
  const x = qrX + QR_BLOCK + 2 * MM;
  return [
    qrOperators(links.qr(card.publicId), qrX, qrY, QR_BLOCK),
    text(fonts, "F2", 12, x, 37 * MM, brand.name),
    text(fonts, "F1", 6.5, x, 32.5 * MM, "Scan the QR or tap the card", true),
    text(fonts, "F3", 9, x, 22 * MM, formatId(card.publicId)),
    text(fonts, "F1", 8, x, 17 * MM, domain),
    "",
  ].join("\n");
}

function back(fonts: Fonts, card: PrintCard, domain: string): string {
  const panelW = 52 * MM;
  const panelH = 14 * MM;
  return [
    text(fonts, "F2", 9, "centre", 41 * MM, "Card code"),
    // Where the scratch-off panel goes.
    `q ${GREY_RG} RG 0.75 w ${pt((CARD_W - panelW) / 2)} ${pt(22 * MM)} ${pt(panelW)} ${pt(panelH)} re S Q`,
    text(fonts, "F3", 18, "centre", 26.5 * MM, formatCardCode(card.code)),
    text(fonts, "F2", 8, "centre", 15 * MM, "Don't buy if the panel is scratched."),
    text(fonts, "F1", 5.5, "centre", 10.5 * MM, `Set up your card after you buy it: scan the front. ${domain}`, true),
    text(fonts, "F3", 6.5, "centre", 5 * MM, formatId(card.publicId), true),
    "",
  ].join("\n");
}

type Links = { qr: (id: string) => string; nfc: (id: string) => string };

function linksFor(appUrl: string): Links {
  const origin = new URL(appUrl).origin;
  return { qr: (id) => `${origin}/q/${id}`, nfc: (id) => `${origin}/t/${id}` };
}

export const printFileNames = (batch: Pick<PrintBatch, "code">) => ({
  zip: `${batch.code}-print-file.zip`,
  pdf: `${batch.code}-cards.pdf`,
  csv: `${batch.code}-codes.csv`,
});

/** Builds the ZIP (PDF + CSV) in memory. */
export async function buildPrintFile(batch: PrintBatch, cards: readonly PrintCard[], appUrl: string): Promise<Uint8Array> {
  const links = linksFor(appUrl);
  const domain = new URL(appUrl).host;

  const doc = await PDFDocument.create();
  doc.setTitle(`${brand.name} print file ${batch.code}`);
  doc.setSubject(batch.name);
  doc.setCreator(brand.name);
  doc.setProducer(brand.name);
  const fonts: Fonts = {
    F1: await doc.embedFont(StandardFonts.Helvetica),
    F2: await doc.embedFont(StandardFonts.HelveticaBold),
    F3: await doc.embedFont(StandardFonts.CourierBold),
  };
  for (const card of cards) {
    addPage(doc, fonts, front(fonts, card, links, domain));
    addPage(doc, fonts, back(fonts, card, domain));
  }
  const pdf = await doc.save({ useObjectStreams: false, objectsPerTick: Infinity });

  const csv = toCsv([
    ["Printed ID", "QR link", "NFC link", "Card code"],
    ...cards.map((c) => [formatId(c.publicId), links.qr(c.publicId), links.nfc(c.publicId), formatCardCode(c.code)]),
  ]);
  const names = printFileNames(batch);
  // The PDF streams are already deflated; only the CSV is worth compressing.
  return zipSync({ [names.pdf]: [pdf, { level: 0 }], [names.csv]: [strToU8(csv), { level: 6 }] });
}

const aad = (batchId: string, version: number) => `print-file:${batchId}:${version}`;

export function sealPrintFile(batchId: string, version: number, zip: Uint8Array): Buffer {
  return encrypt(printFileKey(), zip, aad(batchId, version));
}

/** Throws when the key, the batch, the version or any byte is wrong. */
export function openPrintFile(batchId: string, version: number, sealed: Uint8Array): Buffer {
  return decrypt(printFileKey(), sealed, aad(batchId, version));
}
