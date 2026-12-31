"use client";

import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/client";
import { api, ApiError } from "./api";

/**
 * Owner passkeys (D23) through Better Auth's passkey plugin: WebAuthn with user verification, relying
 * party = this site's host. Registration needs a fresh step-up on the server (403 step_up_required),
 * which is turned into an ApiError so `withStepUp` can ask for the code and retry.
 */

function makeClient() {
  return createAuthClient({ baseURL: window.location.origin, plugins: [passkeyClient()] });
}

let client: ReturnType<typeof makeClient> | null = null;
const auth = () => (client ??= makeClient());

type ClientError = { status?: number; code?: string; message?: string } | null | undefined;

function asApiError(error: ClientError): ApiError {
  return new ApiError(error?.status ?? 400, { code: error?.code, error: error?.message || "That didn't work. Please try again." });
}

/** Sign in to the console with a passkey (instead of email + password). */
export async function signInWithPasskey(): Promise<{ ok: true } | { error: string }> {
  const res = await auth().signIn.passkey();
  if (res.error) {
    const e = res.error as ClientError;
    return { error: e?.code === "AUTH_CANCELLED" ? "Passkey sign-in was cancelled." : "That passkey can't sign in here." };
  }
  return { ok: true };
}

export type PasskeyRow = { id: string; name?: string | null; createdAt: string; deviceType?: string; backedUp?: boolean };

export const listPasskeys = () => api<PasskeyRow[]>("/api/auth/passkey/list-user-passkeys");

/** Adds a passkey for the signed-in console account. Throws ApiError (403 step_up_required without a fresh password check). */
export async function addPasskey(name: string) {
  const res = await auth().passkey.addPasskey({ name });
  if (res?.error) throw asApiError(res.error as ClientError);
}

export const deletePasskey = (id: string) => api("/api/auth/passkey/delete-passkey", { method: "POST", body: { id } });
