import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, inject, it } from "vitest";
import { audit } from "@/server/audit";
import { hmac } from "@/server/crypto";
import { closeDb } from "@/server/db";
import { withOwner, withSystem } from "@/server/db/context";
import { auditLog } from "@/server/db/schema";
import { expectPgError, makeOwner, rawClient } from "./rows";

/** Plan section 7: the audit log is insert-only. */

afterAll(closeDb);

async function writeOne() {
  const owner = await makeOwner();
  const [row] = await withOwner(async (tx) => {
    await audit(tx, {
      actorId: owner.id,
      action: "card.sell",
      target: "qr:7K3M9P2QXH4T",
      ip: "203.0.113.7",
      meta: { email: "rahul@shop.in", cardCode: "ABCD1234", batch: "B-0001" },
    });
    return tx.select().from(auditLog).where(eq(auditLog.actorId, owner.id));
  });
  return row!;
}

describe("audit()", () => {
  it("stores the IP only as an HMAC and redacts secrets and emails in meta", async () => {
    const row = await writeOne();
    expect(row.action).toBe("card.sell");
    expect(row.target).toBe("qr:7K3M9P2QXH4T");
    expect(row.ipHash).toEqual(hmac("ip", "203.0.113.7"));
    expect(row.meta).toEqual({ email: "r•••@shop.in", cardCode: "[redacted]", batch: "B-0001" });
    expect(JSON.stringify(row)).not.toContain("203.0.113.7");
  });

  it("refuses malformed action names", async () => {
    await expect(withSystem((tx) => audit(tx, { actorId: null, action: "Drop Table" }))).rejects.toThrow("bad action name");
  });
});

describe("insert-only", () => {
  it("dtt_app cannot UPDATE, DELETE or TRUNCATE audit_log", async () => {
    const row = await writeOne();
    for (const run of [withOwner, withSystem]) {
      await expectPgError(
        run((tx) => tx.update(auditLog).set({ action: "card.unsell" }).where(eq(auditLog.id, row.id))),
        { code: "42501", message: /permission denied for table audit_log/ },
      );
      await expectPgError(
        run((tx) => tx.delete(auditLog).where(eq(auditLog.id, row.id))),
        { code: "42501", message: /permission denied for table audit_log/ },
      );
      await expectPgError(run((tx) => tx.execute(sql`truncate audit_log`)), { code: "42501" });
    }
  });

  it("even the schema owner cannot change or remove rows (trigger)", async () => {
    const row = await writeOne();
    const client = await rawClient(inject("db").migratorUrl);
    try {
      await expectPgError(client.query("update audit_log set action = 'x.y' where id = $1", [row.id]), {
        message: /audit_log is insert-only/,
      });
      await expectPgError(client.query("delete from audit_log where id = $1", [row.id]), { message: /audit_log is insert-only/ });
      await expectPgError(client.query("truncate audit_log"), { message: /audit_log is insert-only/ });
    } finally {
      await client.end();
    }
    const [again] = await withOwner((tx) => tx.select().from(auditLog).where(eq(auditLog.id, row.id)));
    expect(again?.action).toBe("card.sell");
  });
});
