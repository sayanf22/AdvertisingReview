import type { ProfileLink } from "./types";

/**
 * Where a page button goes. Shared by the page templates (components/templates/parts.tsx) and the
 * server's counted redirect /go/{slug}/{linkId}, so both always agree. Never returns a script URL:
 * phone and email become tel:/mailto:, everything else is an http(s) URL or "#".
 */
export function linkHref(l: ProfileLink) {
  const v = l.url.trim();
  if (!v || v === "#") return "#";
  if (l.kind === "phone") return phoneHref(v);
  if (l.kind === "email") return v.startsWith("mailto:") ? v : `mailto:${v}`;
  if (l.kind === "whatsapp" && /^[\d+\s-]+$/.test(v)) return `https://wa.me/${v.replace(/\D/g, "")}`;
  if (/^javascript:|^data:|^vbscript:/i.test(v)) return "#";
  return /^https?:\/\//.test(v) ? v : `https://${v}`;
}

/** A tel: link with only digits and "+" kept (the Gaadi Hatao "Call driver" button and phone buttons). */
export function phoneHref(phone: string) {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

/**
 * The Gaadi Hatao owner's number as people type it: an optional leading +, then digits, spaces,
 * dashes and brackets, with 7 to 15 digits (the E.164 maximum). Checked by the profile schema on the
 * server and by the editor before saving.
 */
export function phoneAllowed(value: string): boolean {
  if (!/^\+?[0-9 ()-]+$/.test(value)) return false;
  const digits = value.replace(/\D/g, "").length;
  return digits >= 7 && digits <= 15;
}
