"use client";

import { useRouter } from "next/navigation";
import { AccessFlow } from "./access-flow";

export function LoginClient() {
  const router = useRouter();
  return <AccessFlow showDemo onSignedIn={() => router.replace("/dashboard")} />;
}
