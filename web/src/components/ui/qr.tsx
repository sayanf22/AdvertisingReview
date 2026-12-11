import QRCode from "qrcode";
import { cn } from "@/lib/cn";

const cache = new Map<string, { size: number; path: string }>();

function build(value: string) {
  const hit = cache.get(value);
  if (hit) return hit;
  const qr = QRCode.create(value, { errorCorrectionLevel: "M" });
  const { size, data } = qr.modules;
  let path = "";
  // Merge horizontal runs of dark modules into one rect each to keep the SVG small.
  for (let y = 0; y < size; y++) {
    let x = 0;
    while (x < size) {
      if (!data[y * size + x]) {
        x++;
        continue;
      }
      let run = 1;
      while (x + run < size && data[y * size + x + run]) run++;
      path += `M${x} ${y}h${run}v1h-${run}z`;
      x += run;
    }
  }
  const out = { size, path };
  cache.set(value, out);
  return out;
}

/** Real, scannable QR code rendered as a single SVG path. Works on server and client. */
export function Qr({
  value,
  className,
  fg = "currentColor",
  bg = "transparent",
  margin = 0,
  title,
}: {
  value: string;
  className?: string;
  fg?: string;
  bg?: string;
  margin?: number;
  title?: string;
}) {
  const { size, path } = build(value);
  const vb = size + margin * 2;
  return (
    <svg
      viewBox={`${-margin} ${-margin} ${vb} ${vb}`}
      shapeRendering="crispEdges"
      className={cn("block", className)}
      role="img"
      aria-label={title ?? `QR code for ${value}`}
    >
      {bg !== "transparent" && <rect x={-margin} y={-margin} width={vb} height={vb} fill={bg} />}
      <path d={path} fill={fg} />
    </svg>
  );
}
