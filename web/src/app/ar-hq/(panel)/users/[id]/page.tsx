import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { UserDetail } from "@/components/admin/user-detail";

export const metadata: Metadata = { title: "Shop details" };

/**
 * One shop (by its account uuid): account, cards, page, traffic, sign-ins and history, loaded from
 * /api/owner/users/{id}. The panel layout already answers 404 to everyone but an owner; anything that
 * isn't a uuid is 404 here too, and an unknown uuid shows "not found" from the API.
 */
export default async function UserPage({ params }: PageProps<"/ar-hq/users/[id]">) {
  const { id } = await params;
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) notFound();
  return <UserDetail key={parsed.data} id={parsed.data} />;
}
