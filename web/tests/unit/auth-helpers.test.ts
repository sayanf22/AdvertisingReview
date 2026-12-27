import { createOTP } from "@better-auth/utils/otp";
import { beforeAll, describe, expect, it } from "vitest";
import { applyTestEnv } from "../support/test-env";

beforeAll(() => applyTestEnv());

describe("argon2", () => {
  it("hashes with Argon2id m=19456 t=2 p=1 and verifies", async () => {
    const { hashPassword, verifyPassword } = await import("@/server/auth/argon2");
    const hash = await hashPassword("a long enough password here");
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(hash, "a long enough password here")).toBe(true);
    expect(await verifyPassword(hash, "a long enough password her")).toBe(false);
    expect(await verifyPassword("not a hash", "x")).toBe(false);
  });
});

describe("TOTP step matching", () => {
  it("accepts the current step and one either side, nothing else", async () => {
    const { matchTotpStep } = await import("@/server/auth/step-up");
    const secret = "abcdefghijklmnopqrstuvwxyz012345";
    const now = Date.now();
    const step = Math.floor(now / 30_000);
    const otp = createOTP(secret, { digits: 6, period: 30 });
    expect(await matchTotpStep(secret, await otp.hotp(step), now)).toBe(step);
    expect(await matchTotpStep(secret, await otp.hotp(step - 1), now)).toBe(step - 1);
    expect(await matchTotpStep(secret, await otp.hotp(step + 1), now)).toBe(step + 1);
    expect(await matchTotpStep(secret, await otp.hotp(step - 3), now)).toBeNull();
    expect(await matchTotpStep(secret, "12345", now)).toBeNull();
  });
});

describe("email jobs", () => {
  it("seal hides the recipient and the code; open restores them; tampering fails", async () => {
    const { openEmail, sealEmail } = await import("@/server/email/queue");
    const sealed = sealEmail({ kind: "approval_code", to: "rahul@shop.in", data: { code: "482913" } });
    const raw = JSON.stringify(sealed);
    expect(raw).not.toContain("rahul");
    expect(raw).not.toContain("482913");
    expect(openEmail(sealed)).toEqual({ kind: "approval_code", to: "rahul@shop.in", data: { code: "482913" } });
    const bytes = Buffer.from(sealed.p, "base64");
    bytes[bytes.length - 1] ^= 1;
    expect(() => openEmail({ v: 1, p: bytes.toString("base64") })).toThrow();
  });

  it("templates escape values in HTML and carry the plan's approval text", async () => {
    const { renderEmail } = await import("@/server/email/templates");
    const mail = renderEmail("approval_code", { code: "482913", name: "<b>Rakesh</b>" });
    expect(mail.text).toContain("Sign in and enter this code: 482913");
    expect(mail.text).toContain("nothing happens without your password");
    expect(mail.html).not.toContain("<b>Rakesh</b>");
    expect(mail.html).toContain("&lt;b&gt;Rakesh&lt;/b&gt;");
  });
});

describe("session policy", () => {
  it("applies idle and account rules", async () => {
    const { sessionVerdict } = await import("@/server/auth/session-policy");
    const now = Date.now();
    const base = {
      sessionId: "s",
      userId: "u",
      expiresAt: new Date(now + 3600_000),
      lastSeenAt: new Date(now - 60_000),
      role: "user" as const,
      status: "approved" as const,
      emailVerified: true,
      activatedAt: new Date(now - 86400_000),
      twoFactorEnabled: false,
    };
    expect(sessionVerdict(base, now)).toBe("ok");
    // Shopkeepers stay signed in for 30 days.
    expect(sessionVerdict({ ...base, lastSeenAt: new Date(now - 29 * 86400_000) }, now)).toBe("ok");
    expect(sessionVerdict({ ...base, lastSeenAt: new Date(now - 31 * 86400_000) }, now)).toBe("idle");
    expect(sessionVerdict({ ...base, status: "suspended" }, now)).toBe("blocked");
    expect(sessionVerdict({ ...base, activatedAt: null }, now)).toBe("blocked");
    expect(sessionVerdict({ ...base, expiresAt: new Date(now - 1) }, now)).toBe("expired");
    const owner = { ...base, role: "owner" as const, twoFactorEnabled: true };
    expect(sessionVerdict({ ...owner, lastSeenAt: new Date(now - 6 * 86400_000) }, now)).toBe("ok");
    expect(sessionVerdict({ ...owner, lastSeenAt: new Date(now - 8 * 86400_000) }, now)).toBe("idle");
    expect(sessionVerdict({ ...owner, twoFactorEnabled: false }, now)).toBe("blocked");
  });
});
