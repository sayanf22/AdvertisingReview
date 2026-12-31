import { getCookies } from "better-auth/cookies";
import { describe, expect, it } from "vitest";
import { cookieOptions } from "@/server/auth/cookie-options";

/** The session cookie Better Auth sets with our options (same call it makes for every response). */
const sessionCookie = (appUrl: string) => getCookies({ baseURL: appUrl, advanced: cookieOptions(appUrl) }).sessionToken;

describe("session cookie options", () => {
  it("https: Secure, __Secure- prefix, HttpOnly, SameSite=Strict, prefix dtt", () => {
    const o = cookieOptions("https://desintotap.in");
    expect(o.cookiePrefix).toBe("dtt");
    expect(o.useSecureCookies).toBe(true);
    expect(o.defaultCookieAttributes).toEqual({ httpOnly: true, secure: true, sameSite: "strict", path: "/" });
    const cookie = sessionCookie("https://desintotap.in");
    expect(cookie.name).toBe("__Secure-dtt.session_token");
    expect(cookie.attributes).toMatchObject({ httpOnly: true, secure: true, sameSite: "strict", path: "/" });
  });

  it("http (local tests only): not Secure, still HttpOnly and SameSite=Strict", () => {
    const o = cookieOptions("http://localhost:3100");
    expect(o.cookiePrefix).toBe("dtt");
    expect(o.useSecureCookies).toBe(false);
    expect(o.defaultCookieAttributes).toEqual({ httpOnly: true, secure: false, sameSite: "strict", path: "/" });
    const cookie = sessionCookie("http://localhost:3100");
    expect(cookie.name).toBe("dtt.session_token");
    expect(cookie.attributes).toMatchObject({ httpOnly: true, secure: false, sameSite: "strict" });
  });
});
