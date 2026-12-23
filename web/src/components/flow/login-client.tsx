"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { currentRole } from "@/lib/auth";
import { AccessFlow } from "./access-flow";

export function LoginClient() {
  const router = useRouter();

  // Already signed in: go to the dashboard. The server answer also clears a session cookie that no
  // longer works (expired, revoked or idle), so "/" shows the public site again.
  useEffect(() => {
    let live = true;
    void currentRole().then((role) => {
      if (live && role === "user") router.replace("/dashboard");
    });
    return () => {
      live = false;
    };
  }, [router]);

  return (
    <AccessFlow
      onSignedIn={() => {
        router.replace("/dashboard");
        router.refresh();
      }}
    />
  );
}
