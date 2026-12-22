import { CARD_CODE_LENGTH, ID_LENGTH, parseCardCode, parsePublicId } from "@/lib/codes";
import { hmac, randomCrockford, safeEqual } from "../crypto";

/**
 * Card identifiers (plan section 3.1).
 *
 * - public id: 12 Crockford Base32 characters (~60 bits), CSPRNG, printed and in the QR/NFC links.
 * - card code: 8 Crockford Base32 characters (~40 bits), CSPRNG, under the scratch-off panel. Stored only
 *   as HMAC-SHA256(CARD_PEPPER, "publicId:code"); the plain code exists only in the one-time print file.
 */

export { parseCardCode, parsePublicId };

/** Display number of a batch: B-0001. */
export const batchCode = (seq: number) => `B-${String(seq).padStart(4, "0")}`;

export const newPublicId = () => randomCrockford(ID_LENGTH);
export const newCardCode = () => randomCrockford(CARD_CODE_LENGTH);

export function cardCodeHmac(publicId: string, code: string): Buffer {
  return hmac("pepper", publicId, code);
}

/** A placeholder of the right length, hashed when the input isn't a well-formed code (same work either way). */
const FILLER = "0".repeat(CARD_CODE_LENGTH);

/**
 * Does `input` match the card's code? Constant time: the HMAC is always computed and compared, also
 * for malformed input, so neither the timing nor the answer says how close a guess was.
 */
export function cardCodeMatches(card: { publicId: string; cardCodeHmac: Uint8Array }, input: string): boolean {
  const code = parseCardCode(input);
  const same = safeEqual(cardCodeHmac(card.publicId, code ?? FILLER), card.cardCodeHmac);
  return same && code !== null;
}
