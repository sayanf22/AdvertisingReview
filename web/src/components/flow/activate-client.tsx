"use client";

import { useRouter } from "next/navigation";
import { ActivateForm } from "./activate-form";

export function ActivateClient() {
  const router = useRouter();
  return <ActivateForm onDone={() => router.replace("/dashboard")} />;
}
