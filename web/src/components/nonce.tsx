"use client";

import { createContext } from "react";

/**
 * The per-request CSP nonce (set in src/proxy.ts, read in the root layout). Next.js adds it to its own
 * scripts; client code that loads a third-party script (the Turnstile widget) reads it from here.
 */
export const NonceContext = createContext<string | undefined>(undefined);

export function NonceProvider({ nonce, children }: { nonce?: string; children: React.ReactNode }) {
  return <NonceContext.Provider value={nonce}>{children}</NonceContext.Provider>;
}
