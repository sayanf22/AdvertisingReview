import { statusLabel, statusMeaning } from "@/lib/codes";
import { cn } from "@/lib/cn";
import type { CodeStatus } from "@/lib/types";

const styles: Record<CodeStatus, { cls: string; dot: string }> = {
  active: { cls: "bg-ink text-paper", dot: "bg-paper" },
  // Legacy: reads exactly like in stock.
  sold: { cls: "bg-paper text-graphite border border-line", dot: "bg-steel" },
  claim_pending: { cls: "bg-cloud text-ink", dot: "bg-ink animate-pulse-dot" },
  approved: { cls: "bg-mist text-ink border border-ink", dot: "bg-ink animate-pulse-dot" },
  generated: { cls: "bg-paper text-slate border border-dashed border-line", dot: "bg-cloud" },
  in_stock: { cls: "bg-paper text-graphite border border-line", dot: "bg-steel" },
  held: { cls: "bg-paper text-ink border-2 border-dashed border-ink", dot: "bg-ink" },
  suspended: { cls: "bg-cloud text-graphite border border-steel", dot: "bg-graphite" },
  retired: { cls: "bg-cloud text-slate line-through", dot: "bg-slate" },
};

/** `switchedOff`: the owner switched this one card off (status suspended, the account itself is fine). */
export function StatusBadge({ status, switchedOff, className }: { status: CodeStatus; switchedOff?: boolean; className?: string }) {
  const s = styles[status];
  const off = switchedOff && status === "suspended";
  return (
    <span
      title={off ? "You switched this card off. Switch it on to open the page again." : statusMeaning[status]}
      className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap", s.cls, className)}
    >
      <span className={cn("size-1.5 rounded-full", s.dot)} />
      {off ? "Switched off" : statusLabel[status]}
    </span>
  );
}
