import type { ProfileLink } from "./types";

/**
 * Where a page button goes. Shared by the page templates (components/templates/parts.tsx) and the
 * server's counted redirect /go/{slug}/{linkId}, so both always agree. Never returns a script URL:
 * phone and email become tel:/mailto:, everything else is an http(s) URL or "#".
 */
export function linkHref(l: ProfileLink) {
  const v = l.url.trim();
  if (!v || v === "#") return "#";
  if (l.kind === "phone") return `tel:${v.replace(/[^\d+]/g, "")}`;
  if (l.kind === "email") return v.startsWith("mailto:") ? v : `mailto:${v}`;
  if (l.kind === "whatsapp" && /^[\d+\s-]+$/.test(v)) return `https://wa.me/${v.replace(/\D/g, "")}`;
  if (/^javascript:|^data:|^vbscript:/i.test(v)) return "#";
  return /^https?:\/\//.test(v) ? v : `https://${v}`;
}
