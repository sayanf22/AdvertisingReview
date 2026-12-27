import { ID_LENGTH, parsePublicId } from "@/lib/codes";
import { randomCrockford } from "../crypto";

/**
 * Card identifiers (plan section 3.1).
 *
 * - public id: 12 Crockford Base32 characters (~60 bits), CSPRNG, printed and in the QR/NFC links.
 *
 * Cards have no secret card code (FEAT-0): a card in stock opens the sign-up form, and the owner's
 * approval after checking the person's name, phone number and email is the gate.
 */

export { parsePublicId };

/** Display number of a batch: B-0001. */
export const batchCode = (seq: number) => `B-${String(seq).padStart(4, "0")}`;

export const newPublicId = () => randomCrockford(ID_LENGTH);
