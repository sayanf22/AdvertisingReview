"use client";
import { CirclePlay } from "lucide-react";
import { useCallback, useState, useSyncExternalStore } from "react";
import { PlayerDialog } from "@/components/guide/player-dialog";
import { Walkthrough } from "@/components/guide/walkthrough";
import { cn } from "@/lib/cn";
import { customerGuide } from "@/lib/guide/customer";
import { activateGuide, dashboardGuide, ownerLoginGuide } from "@/lib/guide/owner";
import { PageHead } from "./admin-shell";

export const HELP_TABS = [
  { id: "dashboard", label: "Use the dashboard", line: "Make cards, sell them, approve shops and switch cards off", steps: dashboardGuide },
  { id: "activate", label: "Activate a card", line: "Your screen and the customer's phone, in order", steps: activateGuide },
  { id: "login", label: "Sign in", line: "Password, authenticator code, backup code or passkey", steps: ownerLoginGuide },
  { id: "customer", label: "What the customer sees", line: "Scan, sign up, build and publish their page", steps: customerGuide },
] as const;
export type HelpTab = (typeof HELP_TABS)[number]["id"];

const PHONE = "(max-width: 1023px)";
function usePhone() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(PHONE);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(PHONE).matches,
    () => false,
  );
}

const whose = (tab: HelpTab) => (tab === "activate" ? (who: string) => (who === "customer" ? "Customer's phone" : "Your screen") : undefined);
const minutes = (steps: readonly { caption: string; detail?: string }[]) =>
  Math.max(1, Math.round(steps.reduce((ms, s) => ms + Math.min(13_000, Math.max(4_500, 2_600 + `${s.caption} ${s.detail ?? ""}`.split(/\s+/).length * 260)), 0) / 60_000));

/**
 * The owner's guide: one demo per task. On a computer it plays in the page with the list of steps; on a
 * phone each demo opens full screen. `linked` is set when a console page sent the owner to one step.
 */
export function HelpCenter({ tab, at, linked }: { tab: HelpTab; at?: string; linked: boolean }) {
  const phone = usePhone();
  const [current, setCurrent] = useState<{ tab: HelpTab; at?: string }>({ tab, at });
  // Phone: null until the owner picks or closes a demo.
  const [picked, setPicked] = useState<HelpTab | "closed" | null>(null);
  const close = useCallback(() => setPicked("closed"), []);
  const chosen = HELP_TABS.find((t) => t.id === current.tab) ?? HELP_TABS[0];
  const startOf = (steps: (typeof HELP_TABS)[number]["steps"], key?: string) => Math.max(0, steps.findIndex((s) => s.key === key));
  const fullId = !phone || picked === "closed" ? null : (picked ?? (linked ? tab : null));
  const full = HELP_TABS.find((t) => t.id === fullId);

  return (
    <>
      <PageHead title="How to use" line="Short demos of every task, made from the real screens. Pause, drag the timeline or jump to any step." />

      <ul className="space-y-3 lg:hidden">
        {HELP_TABS.map((t) => (
          <li key={t.id}>
            <button type="button" onClick={() => setPicked(t.id)} className="flex w-full items-center gap-4 rounded-3xl bg-paper p-5 text-left active:scale-[0.99]">
              <CirclePlay className="size-10 shrink-0" />
              <span className="min-w-0">
                <span className="block text-base font-bold">{t.label}</span>
                <span className="block text-sm text-slate">{t.line}</span>
                <span className="mt-1 block text-xs font-semibold text-graphite">
                  {t.steps.length} steps · about {minutes(t.steps)} min
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {full && <PlayerDialog key={full.id} title={full.label} steps={full.steps} start={full.id === tab ? startOf(full.steps, at) : 0} whoLabel={whose(full.id)} onClose={close} />}

      <div className="hidden lg:block">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Demo">
          {HELP_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={t.id === chosen.id}
              onClick={() => setCurrent({ tab: t.id })}
              className={cn("h-11 shrink-0 rounded-full border px-5 text-sm font-bold transition-colors", t.id === chosen.id ? "border-ink bg-ink text-paper" : "border-line bg-paper hover:border-ink")}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="mt-4 rounded-3xl bg-paper p-8">
          <p className="mx-auto mb-4 max-w-4xl text-sm text-slate">
            {chosen.line} · {chosen.steps.length} steps · about {minutes(chosen.steps)} min
          </p>
          <div className="mx-auto max-w-4xl">
            {/* Not rendered on a phone, so a hidden demo never plays behind the list. */}
            {!phone && <Walkthrough key={chosen.id} steps={chosen.steps} start={startOf(chosen.steps, current.at)} whoLabel={whose(chosen.id)} chapters="open" />}
          </div>
        </div>
      </div>
    </>
  );
}
