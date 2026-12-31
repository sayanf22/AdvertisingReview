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
    };
    expect(sessionVerdict(base, now)).toBe("ok");
    // Shopkeepers stay signed in for 30 days.
    expect(sessionVerdict({ ...base, lastSeenAt: new Date(now - 29 * 86400_000) }, now)).toBe("ok");
    expect(sessionVerdict({ ...base, lastSeenAt: new Date(now - 31 * 86400_000) }, now)).toBe("idle");
    expect(sessionVerdict({ ...base, status: "suspended" }, now)).toBe("blocked");
    expect(sessionVerdict({ ...base, activatedAt: null }, now)).toBe("blocked");
    expect(sessionVerdict({ ...base, expiresAt: new Date(now - 1) }, now)).toBe("expired");
    // Console accounts (superadmin = owner, admin = staff): 7 days idle, approved only. Email +
    // password is enough; no second factor is needed (console accounts D2).
    for (const role of ["owner", "staff"] as const) {
      const account = { ...base, role, emailVerified: false, activatedAt: null };
      expect(sessionVerdict(account, now)).toBe("ok");
      expect(sessionVerdict({ ...account, lastSeenAt: new Date(now - 6 * 86400_000) }, now)).toBe("ok");
      expect(sessionVerdict({ ...account, lastSeenAt: new Date(now - 8 * 86400_000) }, now)).toBe("idle");
      expect(sessionVerdict({ ...account, status: "suspended" }, now)).toBe("blocked");
      expect(sessionVerdict({ ...account, status: "pending" }, now)).toBe("blocked");
      expect(sessionVerdict({ ...account, status: "rejected" }, now)).toBe("blocked");
    }
  });
});
