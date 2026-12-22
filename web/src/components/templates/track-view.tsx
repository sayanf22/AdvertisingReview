"use client";

import { useEffect } from "react";
import { track } from "@/lib/analytics-track";

/**
 * One view beacon per page load (plan section 10, D20). The server decides the source: a visit that
 * came through /q or /t was already counted as a scan or tap (dtt_src cookie), anything else counts as
 * a shared-link view. Sends nothing unless NEXT_PUBLIC_TRACKING=on.
 */
export function TrackView({ slug }: { slug: string }) {
  useEffect(() => {
    track({ type: "view", slug, source: "link" });
  }, [slug]);
  return null;
}
