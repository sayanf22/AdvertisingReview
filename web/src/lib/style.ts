import type { ProfileStyle } from "./types";

export const defaultStyle: ProfileStyle = {
  bgType: "solid",
  background: "#ffffff",
  gradientTo: "#e8ecf4",
  gradientAngle: 160,
  overlay: 45,
  headingSize: 50,
  avatarShape: "circle",
  avatarSize: 50,
  accent: "#0a0a0a",
  buttonSize: 45,
  radius: 100,
  buttonStyle: "outline",
  buttonBorder: 1,
  buttonShadow: "none",
  buttonAlign: "left",
  showIcons: true,
  spacing: 50,
  animate: true,
};

/** Fills in options added later so older drafts keep working. */
export const withDefaults = (s?: Partial<ProfileStyle>): ProfileStyle => ({ ...defaultStyle, ...s });

export const backgroundSwatches = ["#ffffff", "#f2f2f2", "#faf7f2", "#eef2f7", "#202020", "#0a0a0a"];
export const accentSwatches = ["#0a0a0a", "#ffffff", "#6b6b6b", "#2563eb", "#16a34a", "#dc2626", "#ea580c", "#7c3aed"];

export const isHex = (v?: string): v is string => !!v && /^#[0-9a-f]{6}$/i.test(v);

function luminance(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}

/** Black or white, whichever reads better on the given colour. */
export function readableOn(hex: string) {
  if (!isHex(hex)) return "#0a0a0a";
  return luminance(hex) > 0.42 ? "#0a0a0a" : "#ffffff";
}

export function isDark(hex: string) {
  return readableOn(hex) === "#ffffff";
}

function rgba(hex: string, alpha: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255} / ${alpha})`;
}

/** Only data: URLs we created, or same-origin/https uploads, may be used as backgrounds. */
function safeImage(src?: string) {
  if (!src) return null;
  if (/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(src) || /^https:\/\/[^\s"'()]+$/i.test(src) || /^\/[^\s"'()]+$/.test(src)) return src;
  return null;
}

/** CSS variables consumed by the templates (see .tpl rules in globals.css). */
export function styleVars(input: Partial<ProfileStyle>): React.CSSProperties {
  const s = withDefaults(input);
  const bg = isHex(s.background) ? s.background : defaultStyle.background;
  const to = isHex(s.gradientTo) ? s.gradientTo : bg;
  const accent = isHex(s.accent) ? s.accent : defaultStyle.accent;
  const fg = isHex(s.textColor) ? s.textColor : readableOn(bg);
  const clamp = (v: number) => Math.max(0, Math.min(100, Number.isFinite(v) ? v : 50));
  const size = clamp(s.buttonSize);
  const r = clamp(s.radius);
  const btnH = 44 + size * 0.16; // 44px to 60px
  const img = s.bgType === "image" ? safeImage(s.bgImage) : null;
  const overlay = Math.max(0, Math.min(80, s.overlay)) / 100;

  const paint =
    s.bgType === "gradient"
      ? `linear-gradient(${Math.round(s.gradientAngle)}deg, ${bg}, ${to})`
      : img
        ? `linear-gradient(${rgba(bg, overlay)}, ${rgba(bg, overlay)}), url("${img}") center / cover no-repeat`
        : bg;

  return {
    "--t-bg": bg,
    "--t-paint": paint,
    "--t-fg": fg,
    "--t-accent": accent,
    "--t-on-accent": readableOn(accent),
    "--t-btn-h": `${btnH}px`,
    "--t-btn-fs": `${13.5 + size * 0.025}px`,
    "--t-btn-r": r >= 96 ? "999px" : `${4 + r * 0.24}px`,
    "--t-card-r": `${6 + r * 0.2}px`,
    "--t-btn-bw": `${Math.max(0, Math.min(4, s.buttonBorder))}px`,
    "--t-btn-sh":
      s.buttonShadow === "lifted" ? "0 14px 28px -12px rgb(0 0 0 / 0.45)" : s.buttonShadow === "soft" ? "0 6px 16px -8px rgb(0 0 0 / 0.3)" : "none",
    "--t-hs": `${0.85 + clamp(s.headingSize) * 0.004}`,
    "--t-av": `${0.75 + clamp(s.avatarSize) * 0.006}`,
    "--t-av-r": s.avatarShape === "square" ? "10px" : s.avatarShape === "rounded" ? "26%" : "999px",
    "--t-space": `${0.6 + clamp(s.spacing) * 0.01}`,
    "--t-space-pad": `${(clamp(s.spacing) * 0.008).toFixed(2)}rem`,
  } as React.CSSProperties;
}
