/**
 * Click and view tracking for public pages.
 * Off until the backend exists: set NEXT_PUBLIC_TRACKING=on and add POST /api/events.
 * Payload is small and anonymous (no names, no raw IP in the browser).
 */
export type TrackEvent =
  | { type: "view"; slug: string; source: "qr" | "nfc" | "link" }
  | { type: "click"; slug: string; linkId: string; kind: string }
  | { type: "alert"; slug: string; message: string };

export function track(event: TrackEvent) {
  if (process.env.NEXT_PUBLIC_TRACKING !== "on" || typeof navigator === "undefined") return;
  const body = JSON.stringify({ ...event, at: Date.now() });
  if (navigator.sendBeacon) navigator.sendBeacon("/api/events", new Blob([body], { type: "application/json" }));
}
