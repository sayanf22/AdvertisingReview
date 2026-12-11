"use client";

import { ArrowDownRight, ArrowUpRight, BellRing, Eye, MousePointerClick, Nfc, QrCode, Users } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { LinkIcon } from "@/components/ui/link-icon";
import { getAnalytics, type RangeDays } from "@/lib/analytics";
import { cn } from "@/lib/cn";
import { useDraft } from "@/lib/draft";
import { AreaChart, BarList, Donut, HourBars, Sparkline } from "./charts";
import { DashPage, useDashboard } from "./dashboard-shell";

const ranges: RangeDays[] = [7, 30, 90];

export function useAnalytics(days: RangeDays) {
  const { email } = useDashboard();
  const { profile, ready } = useDraft(email);
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- dates are only known on the client
    setNow(new Date());
  }, []);
  const data = useMemo(() => (ready && now ? getAnalytics(email, profile, days, now) : null), [ready, now, email, profile, days]);
  return { data, profile };
}

export function Change({ value }: { value: number }) {
  const up = value >= 0;
  return (
    <span className={cn("inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs font-bold tabular-nums", up ? "bg-ink text-paper" : "bg-cloud text-graphite")}>
      {up ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
      {Math.abs(value)}%
    </span>
  );
}

export function AnalyticsView() {
  const [days, setDays] = useState<RangeDays>(30);
  const { data, profile } = useAnalytics(days);
  const vehicle = profile.kind === "vehicle";

  return (
    <DashPage
      title="Analytics"
      line={vehicle ? "Scans and owner alerts." : "Views, scans and button clicks."}
      actions={
        <div className="inline-flex rounded-full border border-line bg-paper p-1" role="radiogroup" aria-label="Date range">
          {ranges.map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={days === r}
              onClick={() => setDays(r)}
              className={cn("h-9 rounded-full px-4 text-sm font-semibold transition-colors", days === r ? "bg-ink text-paper" : "text-graphite hover:text-ink")}
            >
              {r} days
            </button>
          ))}
        </div>
      }
    >
      {!data ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <span key={i} className="h-36 animate-pulse rounded-[1.75rem] bg-paper" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
            <Kpi icon={<Eye className="size-4" />} label="Page views" value={data.totals.views} change={data.change.views} spark={data.series.map((s) => s.views)} dark />
            <Kpi icon={<QrCode className="size-4" />} label="QR scans" value={data.totals.scans} change={data.change.scans} spark={data.series.map((s) => Math.round(s.views * 0.62))} />
            <Kpi icon={<Nfc className="size-4" />} label="NFC taps" value={data.totals.taps} change={data.change.taps} spark={data.series.map((s) => Math.round(s.views * 0.21))} />
            <Kpi
              icon={vehicle ? <BellRing className="size-4" /> : <MousePointerClick className="size-4" />}
              label={vehicle ? "Owner alerts" : "Button clicks"}
              value={data.totals.clicks}
              change={data.change.clicks}
              spark={data.series.map((s) => s.clicks)}
            />
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-[1.6fr_1fr]">
            <Card title="Over time">
              <AreaChart data={data.series} />
            </Card>
            <Card title="Summary">
              <dl className="grid grid-cols-2 gap-4">
                <Stat icon={<Users className="size-4" />} label="Visitors" value={data.totals.visitors.toLocaleString("en-IN")} />
                <Stat icon={<MousePointerClick className="size-4" />} label="Click rate" value={`${data.totals.ctr}%`} />
              </dl>
              <div className="mt-6 border-t border-line pt-5">
                <p className="mb-4 text-sm font-semibold">How people arrive</p>
                <Donut data={data.sources} />
              </div>
            </Card>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {vehicle && data.alerts ? (
              <Card title="Alerts sent">
                <BarList data={data.alerts.map((a) => ({ key: a.message, label: a.message, value: a.count }))} icon={() => <BellRing className="size-4 shrink-0" />} />
              </Card>
            ) : (
              <Card title="Clicks by button">
                <BarList
                  data={data.links.map((l) => ({ key: l.id, label: l.label, value: l.clicks }))}
                  icon={(k) => {
                    const l = data.links.find((x) => x.id === k);
                    return l ? (
                      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-paper">
                        <LinkIcon kind={l.kind} className="size-4" />
                      </span>
                    ) : null;
                  }}
                />
              </Card>
            )}
            <div className="grid gap-4">
              <Card title="Busiest hours">
                <HourBars values={data.hours} />
              </Card>
              <Card title="Devices">
                <BarList data={data.devices.map((d) => ({ key: d.name, label: d.name, value: d.value }))} />
              </Card>
            </div>
          </div>
          <div className="mt-6 rounded-[1.75rem] bg-paper p-5 text-sm text-graphite md:p-6">
            <p className="font-bold text-ink">How we count</p>
            <p className="mt-1.5">
              QR scans and NFC taps are counted on our server the moment the link opens. QR and NFC use different links, so they never mix. Bots, link previews and
              browser prefetches are left out, and repeat scans within 30 seconds count once. Phone and email button clicks are approximate.
            </p>
            <p className="mt-2 text-xs font-medium text-slate">Demo numbers. Live counting starts when the backend is connected.</p>
          </div>
        </>
      )}
    </DashPage>
  );
}

function Kpi({ icon, label, value, change, spark, dark }: { icon: React.ReactNode; label: string; value: number; change: number; spark: number[]; dark?: boolean }) {
  return (
    <div className={cn("flex flex-col rounded-[1.75rem] p-5 md:p-6", dark ? "bg-ink text-paper" : "bg-paper")}>
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-sm font-semibold opacity-85">
          {icon}
          {label}
        </span>
      </div>
      <p className="mt-4 text-3xl font-extrabold tracking-tight tabular-nums md:text-4xl">{value.toLocaleString("en-IN")}</p>
      <div className="mt-2 flex items-center gap-2">
        <span className={dark ? "[&>span]:bg-paper [&>span]:text-ink" : ""}>
          <Change value={change} />
        </span>
        <span className="text-xs font-medium opacity-70">vs previous</span>
      </div>
      <Sparkline values={spark} className={cn("mt-3", dark ? "text-paper/70" : "text-ink/60")} />
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-[1.75rem] bg-paper p-5 md:p-6">
      <h2 className="mb-4 text-base font-bold">{title}</h2>
      {children}
    </section>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-mist p-4">
      <dt className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate">
        {icon}
        {label}
      </dt>
      <dd className="mt-1.5 text-2xl font-extrabold tabular-nums">{value}</dd>
    </div>
  );
}
