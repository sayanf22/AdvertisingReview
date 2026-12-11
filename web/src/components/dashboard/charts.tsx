"use client";

import { m } from "motion/react";
import { useId, useState } from "react";
import { cn } from "@/lib/cn";

/** Two-series area chart (views and clicks) with a hover readout. Pure SVG. */
export function AreaChart({ data }: { data: { label: string; views: number; clicks: number }[] }) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  const W = 640;
  const H = 220;
  const P = { t: 12, r: 8, b: 26, l: 8 };
  const max = Math.max(1, ...data.map((d) => d.views)) * 1.12;
  const x = (i: number) => P.l + (i * (W - P.l - P.r)) / Math.max(1, data.length - 1);
  const y = (v: number) => P.t + (H - P.t - P.b) * (1 - v / max);
  const path = (key: "views" | "clicks") => data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(d[key]).toFixed(1)}`).join(" ");
  const area = (key: "views" | "clicks") => `${path(key)} L${x(data.length - 1)} ${H - P.b} L${x(0)} ${H - P.b} Z`;
  const tick = Math.ceil(data.length / 6);
  const h = hover ?? data.length - 1;

  return (
    <div className="relative">
      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        <span className="inline-flex items-center gap-2 font-semibold">
          <span className="size-2.5 rounded-full bg-ink" /> Views <span className="font-bold tabular-nums">{data[h]?.views}</span>
        </span>
        <span className="inline-flex items-center gap-2 font-semibold">
          <span className="size-2.5 rounded-full bg-steel" /> Clicks <span className="font-bold tabular-nums">{data[h]?.clicks}</span>
        </span>
        <span className="ml-auto text-xs font-semibold text-slate">{data[h]?.label}</span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full touch-none select-none"
        role="img"
        aria-label="Views and clicks over time"
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - rect.left) / rect.width) * W;
          setHover(Math.max(0, Math.min(data.length - 1, Math.round(((px - P.l) / (W - P.l - P.r)) * (data.length - 1)))));
        }}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={`${id}-v`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0a0a0a" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#0a0a0a" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1={P.l} x2={W - P.r} y1={y(max * f)} y2={y(max * f)} stroke="#ececec" strokeDasharray="3 5" />
        ))}
        <m.path d={area("views")} fill={`url(#${id}-v)`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8 }} />
        <m.path d={path("views")} fill="none" stroke="#0a0a0a" strokeWidth="2.5" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }} />
        <m.path d={path("clicks")} fill="none" stroke="#a8a8a8" strokeWidth="2" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.1, delay: 0.15, ease: [0.22, 1, 0.36, 1] }} />
        <line x1={x(h)} x2={x(h)} y1={P.t} y2={H - P.b} stroke="#0a0a0a" strokeOpacity="0.15" />
        <circle cx={x(h)} cy={y(data[h]?.views ?? 0)} r="5" fill="#fff" stroke="#0a0a0a" strokeWidth="2.5" />
        <circle cx={x(h)} cy={y(data[h]?.clicks ?? 0)} r="4" fill="#fff" stroke="#a8a8a8" strokeWidth="2" />
        {data.map((d, i) =>
          i % tick === 0 || i === data.length - 1 ? (
            <text key={d.label + i} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"} className="fill-slate text-[11px] font-medium">
              {d.label}
            </text>
          ) : null,
        )}
      </svg>
    </div>
  );
}

/** Small trend line for KPI cards. */
export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const W = 120;
  const H = 36;
  const max = Math.max(1, ...values);
  const min = Math.min(...values);
  const d = values
    .map((v, i) => `${i ? "L" : "M"}${((i * W) / Math.max(1, values.length - 1)).toFixed(1)} ${(H - 3 - ((v - min) / Math.max(1, max - min)) * (H - 6)).toFixed(1)}`)
    .join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={cn("h-9 w-full", className)} aria-hidden preserveAspectRatio="none">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

/** Donut with legend. */
export function Donut({ data }: { data: { name: string; value: number }[] }) {
  const total = data.reduce((a, b) => a + b.value, 0) || 1;
  const colours = ["#0a0a0a", "#7a7a7a", "#cfcfcf"];
  const R = 42;
  const C = 2 * Math.PI * R;
  const lens = data.map((d) => (d.value / total) * C);
  const starts = lens.map((_, i) => lens.slice(0, i).reduce((a, b) => a + b, 0));
  return (
    <div className="flex items-center gap-6">
      <svg viewBox="0 0 100 100" className="size-32 shrink-0 -rotate-90" role="img" aria-label="Traffic sources">
        <circle cx="50" cy="50" r={R} fill="none" stroke="#f2f2f2" strokeWidth="14" />
        {data.map((d, i) => {
          const len = lens[i]!;
          return (
            <m.circle
              key={d.name}
              cx="50"
              cy="50"
              r={R}
              fill="none"
              stroke={colours[i % colours.length]}
              strokeWidth="14"
              strokeDasharray={`${len} ${C - len}`}
              strokeDashoffset={-starts[i]!}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: i * 0.12 }}
            />
          );
        })}
      </svg>
      <ul className="min-w-0 flex-1 space-y-3">
        {data.map((d, i) => (
          <li key={d.name} className="flex items-center gap-2.5 text-sm">
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: colours[i % colours.length] }} />
            <span className="min-w-0 flex-1 truncate font-medium">{d.name}</span>
            <span className="font-bold tabular-nums">{Math.round((d.value / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Horizontal bars, sorted by value. */
export function BarList({ data, icon }: { data: { key: string; label: string; value: number }[]; icon?: (key: string) => React.ReactNode }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <ul className="space-y-2.5">
      {data.map((d, i) => (
        <li key={d.key} className="relative overflow-hidden rounded-xl">
          <m.span
            className="absolute inset-y-0 left-0 rounded-xl bg-mist"
            initial={{ width: 0 }}
            animate={{ width: `${(d.value / max) * 100}%` }}
            transition={{ duration: 0.8, delay: i * 0.05, ease: [0.22, 1, 0.36, 1] }}
          />
          <span className="relative flex items-center gap-3 px-3 py-2.5">
            {icon?.(d.key)}
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{d.label}</span>
            <span className="text-sm font-bold tabular-nums">{d.value.toLocaleString("en-IN")}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** 24 small columns for busy hours. */
export function HourBars({ values }: { values: number[] }) {
  const max = Math.max(1, ...values);
  const peak = values.indexOf(max);
  return (
    <div>
      <div className="flex h-24 items-end gap-[3px]">
        {values.map((v, h) => (
          <m.span
            key={h}
            title={`${h}:00`}
            className={cn("flex-1 rounded-t-[3px]", h === peak ? "bg-ink" : "bg-cloud")}
            initial={{ height: 0 }}
            animate={{ height: `${(v / max) * 100}%` }}
            transition={{ duration: 0.6, delay: h * 0.015 }}
          />
        ))}
      </div>
      <div className="mt-2 flex justify-between text-[11px] font-medium text-slate">
        <span>12am</span>
        <span>6am</span>
        <span>12pm</span>
        <span>6pm</span>
        <span>11pm</span>
      </div>
    </div>
  );
}
