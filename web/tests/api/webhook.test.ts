import { createHmac, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { emailSuppressions, webhookEvents } from "@/server/db/schema";
import { signedInOwner, stepUp, type OwnerSession } from "../support/cards";
import { makeUserAccount } from "../support/fixtures";
import { Client, freshIp } from "../support/http";
import { expectNoMail, waitForMail } from "../support/mailbox";

/** POST /api/webhooks/resend: Svix-signed Resend events put bounced and complained addresses on the suppression list. */

afterAll(async () => {
  await stopBoss();
});

const base = () => inject("stack").baseUrl;
const secret = () => inject("stack").env.RESEND_WEBHOOK_SECRET!;

function sign(body: string, opts: { id?: string; at?: number; key?: string } = {}) {
  const id = opts.id ?? `msg_${randomUUID()}`;
  const timestamp = String(Math.floor((opts.at ?? Date.now()) / 1000));
  const key = Buffer.from((opts.key ?? secret()).slice("whsec_".length), "base64");
  const signature = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return { "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v1,${signature}` };
}

async function deliver(body: string, headers: Record<string, string>, ip = freshIp()) {
  const res = await fetch(`${base()}/api/webhooks/resend`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": ip, "user-agent": "Svix-Webhooks/1.0", ...headers },
    body,
  });
  return { status: res.status, body: await res.text() };
}

const bounced = (to: string, type = "Permanent") =>
  JSON.stringify({ type: "email.bounced", created_at: new Date().toISOString(), data: { email_id: randomUUID(), to: [to], subject: "x", bounce: { type, subType: "General", message: "x" } } });

const suppressionOf = async (email: string) =>
  (await withSystem((tx) => tx.select().from(emailSuppressions).where(sql`${emailSuppressions.email} = ${email}`)))[0];

describe("Resend webhook", () => {
  let session: OwnerSession;
  beforeAll(async () => {
    session = await signedInOwner();
    await stepUp(session);
  });

  it("a hard bounce flags the account, the console shows it, and later emails to it are skipped", async () => {
    const user = await makeUserAccount("approved");
    const body = bounced(user.email);
    const res = await deliver(body, sign(body));
    expect(res).toEqual({ status: 200, body: JSON.stringify({ ok: true }) });
    expect(await suppressionOf(user.email)).toMatchObject({ reason: "bounce" });

    const list = await session.client.get<{ users: { id: string; emailProblem: string | null }[] }>(`/api/owner/users?status=approved&q=${encodeURIComponent(user.email)}`);
    expect(list.body.users.find((u) => u.id === user.id)?.emailProblem).toBe("bounce");

    // The owner resends the code: the worker skips the bounced address, nothing is sent.
    const started = Date.now();
    expect((await session.client.post(`/api/owner/users/${user.id}/resend-code`)).status).toBe(200);
    await expectNoMail(user.email, "approval_code", 6_000, started);
  });

  it("a temporary bounce changes nothing; a complaint is flagged", async () => {
    const soft = await makeUserAccount("approved");
    const softBody = bounced(soft.email, "Transient");
    expect((await deliver(softBody, sign(softBody))).status).toBe(200);
    expect(await suppressionOf(soft.email)).toBeUndefined();

    const spam = await makeUserAccount("approved");
    const body = JSON.stringify({ type: "email.complained", created_at: new Date().toISOString(), data: { email_id: randomUUID(), to: [spam.email] } });
    expect((await deliver(body, sign(body))).status).toBe(200);
    expect(await suppressionOf(spam.email)).toMatchObject({ reason: "complaint" });
  });

  it("each delivery id is applied once; suppression.removed takes the address off again", async () => {
    const user = await makeUserAccount("active");
    const added = JSON.stringify({ type: "suppression.added", data: { id: randomUUID(), email: user.email, origin: "bounce", source_id: null } });
    const addedHeaders = sign(added);
    expect((await deliver(added, addedHeaders)).status).toBe(200);
    expect(await suppressionOf(user.email)).toMatchObject({ reason: "bounce" });

    const removed = JSON.stringify({ type: "suppression.removed", data: { id: randomUUID(), email: user.email, origin: "bounce" } });
    expect((await deliver(removed, sign(removed))).status).toBe(200);
    expect(await suppressionOf(user.email)).toBeUndefined();

    // Resend retries the first delivery with the same svix-id: already applied, nothing changes.
    expect((await deliver(added, sign(added, { id: addedHeaders["svix-id"] }))).status).toBe(200);
    expect(await suppressionOf(user.email)).toBeUndefined();
    const rows = await withSystem((tx) => tx.select().from(webhookEvents).where(eq(webhookEvents.id, addedHeaders["svix-id"])));
    expect(rows).toHaveLength(1);

    // Sending works again for that address.
    const started = Date.now();
    expect((await new Client().post("/api/auth/request-password-reset", { email: user.email }, { headers: { "x-turnstile-token": "ok" } })).status).toBe(200);
    await waitForMail(user.email, "reset_link", { after: started });
  });

  it("refuses a bad signature, another secret, an old or future timestamp, a non-JSON body and a body over 64 KB", async () => {
    const user = await makeUserAccount("approved");
    const body = bounced(user.email);
    const good = sign(body);
    expect((await deliver(body, { ...good, "svix-signature": "v1,AAAA" })).status).toBe(400);
    expect((await deliver(body, sign(body, { key: `whsec_${Buffer.alloc(32, 1).toString("base64")}` }))).status).toBe(400);
    expect((await deliver(body, sign(body, { at: Date.now() - 6 * 60_000 }))).status).toBe(400);
    expect((await deliver(body, sign(body, { at: Date.now() + 6 * 60_000 }))).status).toBe(400);
    expect((await deliver(body, {})).status).toBe(400);
    expect((await deliver("not json", sign("not json"))).status).toBe(400);
    const big = JSON.stringify({ type: "email.bounced", pad: "x".repeat(70_000) });
    expect((await deliver(big, sign(big))).status).toBe(413);
    expect(await suppressionOf(user.email)).toBeUndefined();
  });

  it("limits each network to 120 deliveries a minute", async () => {
    const ip = freshIp();
    const statuses: number[] = [];
    for (let i = 0; i < 121; i++) statuses.push((await deliver("{}", { "svix-id": "x" }, ip)).status);
    expect(statuses.slice(0, 120).every((s) => s === 400)).toBe(true);
    expect(statuses[120]).toBe(429);
  });
});
