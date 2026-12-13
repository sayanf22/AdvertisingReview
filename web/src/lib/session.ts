"use client";

import { useEffect, useState } from "react";
import { OWNER_COOKIE, USER_COOKIE } from "./brand";

/**
 * DEMO sessions only. These cookies are readable by JavaScript and unsigned, so they
 * just drive the frontend routing. The real backend must issue httpOnly, Secure,
 * SameSite cookies with a server-side session (docs/security-and-backend-flow.md).
 */
function setCookie(name: string, value: string, maxAge: number) {
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; SameSite=Strict${location.protocol === "https:" ? "; Secure" : ""}`;
}

function getCookie(name: string) {
  const hit = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null;
}

/** The session remembers the account's sessionVersion; bumping it (password reset, suspend) signs out every device. */
export const startUserSession = (email: string, version = 0) => setCookie(USER_COOKIE, `${email}|${version}`, 60 * 60 * 8);
export const endUserSession = () => setCookie(USER_COOKIE, "", 0);
export const getUserEmail = () => getCookie(USER_COOKIE)?.split("|")[0] || null;
export const getUserSessionVersion = () => Number(getCookie(USER_COOKIE)?.split("|")[1] ?? 0) || 0;

export const startOwnerSession = (email: string) => setCookie(OWNER_COOKIE, email, 60 * 60 * 2);
export const endOwnerSession = () => setCookie(OWNER_COOKIE, "", 0);
export const getOwnerEmail = () => getCookie(OWNER_COOKIE);

export function useUserEmail() {
  const [email, setEmail] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- cookies are only readable after mount
    setEmail(getUserEmail());
  }, []);
  return email;
}
