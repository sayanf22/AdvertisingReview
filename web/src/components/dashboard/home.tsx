"use client";

import { ArrowRight, ArrowUpRight, Check, Eye, MousePointerClick, QrCode, SquarePen } from "lucide-react";
import { m } from "motion/react";
import Link from "next/link";
import { useState } from "react";
import { ProfileView } from "@/components/templates/profile-view";
import { AiMark } from "@/components/ui/ai-mark";
import { Button, ButtonLink } from "@/components/ui/button";
import { PhoneFrame } from "@/components/ui/phone-frame";
import { Qr } from "@/components/ui/qr";
import { cn } from "@/lib/cn";
import { formatId, qrUrl } from "@/lib/codes";
import { useDraft } from "@/lib/draft";
import { getPreset, pageKinds } from "@/lib/templates";
import { alertTotal, Change, useAnalytics } from "./analytics-view";
import { Sparkline } from "./charts";
import { DashPage, useDashboard } from "./dashboard-shell";
import { KindIcon } from "./kind-icon";

export function DashboardHome() {
  const { account } = useDashboard();
  const draft = useDraft();
  const { profile, ready, live, changed, slug } = draft;
  const { data } = useAnalytics(7);
  const [error, setError] = useState("");
  const [publishing, setPublishing] = useState(false);
  const pub = { changed, slug: slug || account.businessSlug };

  const vehicle = profile.kind === "vehicle";
  const menuPhotos = (profile.menuMode ?? "pages") === "pages";
  const menuDone = menuPhotos ? (profile.menuPages ?? []).some((p) => p.src) : (profile.menu ?? []).some((c) => c.items.some((i) => i.name.trim()));
  const checks = [
    { label: vehicle ? "Number plate" : "Name", done: vehicle ? !!profile.vehicle?.plate : !!profile.name.trim() },
    { label: profile.kind === "menu" ? (menuPhotos ? "Menu photos" : "Dishes") : vehicle ? "Alert messages" : "About", done: profile.kind === "menu" ? menuDone : vehicle ? (profile.vehicle?.messages.length ?? 0) > 0 : profile.about.trim().length > 20 },
    // Gaadi Hatao: the "Call driver" button needs the owner's number. Other pages: a button counts only
    // when it has both a name and a link (an empty or "#" link goes nowhere).
    vehicle
      ? { label: "Owner phone", done: !!profile.vehicle?.phone?.trim() }
      : { label: "Buttons", done: profile.links.filter((l) => l.label.trim() && l.url.trim() && l.url.trim() !== "#").length >= 2 },
    { label: "QR linked", done: !!account.qrId },
    { label: "Published", done: live },
  ];
  const doneCount = checks.filter((c) => c.done).length;
  const kind = pageKinds.find((k) => k.id === profile.kind);

  return (
    <DashPage
      title={`Hi, ${account.ownerName.split(" ")[0]}`}
      line={account.businessName}
      actions={
        <span className={cn("inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-sm font-semibold", live ? "bg-ink text-paper" : "border border-line bg-paper")}>
          <span className={cn("size-2 rounded-full", live ? "animate-pulse-dot bg-paper [--pulse-from:0.364]" : "bg-steel")} />
          {live ? "Live" : "Draft"}
        </span>
      }
    >
      {/* Last 7 days */}
      <Link href="/dashboard/analytics" className="group mb-4 grid gap-3 rounded-[2rem] bg-paper p-5 transition-shadow hover:shadow-md sm:grid-cols-3 md:p-6">
        {[
          { label: "Views", icon: Eye, value: data?.totals.views, change: data?.change.views, spark: data?.series.map((s) => s.views) },
          // The daily series has views and clicks only; scans get no sparkline rather than an estimated one.
          { label: "QR scans", icon: QrCode, value: data?.totals.scans, change: data?.change.scans, spark: undefined },
          // Vehicle pages count owner alerts (no daily series or change for those).
          vehicle
            ? { label: "Owner alerts", icon: MousePointerClick, value: data ? alertTotal(data) : undefined, change: undefined, spark: undefined }
            : { label: "Clicks", icon: MousePointerClick, value: data?.totals.clicks, change: data?.change.clicks, spark: data?.series.map((s) => s.clicks) },
        ].map((k) => (
          <div key={k.label} className="rounded-2xl bg-mist p-4">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-graphite">
                <k.icon className="size-4" /> {k.label}
              </span>
              <span className="text-xs font-semibold text-slate">7 days</span>
            </div>
            <div className="mt-2 flex items-end justify-between gap-3">
              <span className="text-3xl font-extrabold tabular-nums">{k.value?.toLocaleString("en-IN") ?? "–"}</span>
              {k.change !== undefined && <Change value={k.change} />}
            </div>
            {k.spark && <Sparkline values={k.spark} className="mt-2 text-ink/60" />}
          </div>
        ))}
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold sm:col-span-3">
          Full analytics <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
        </span>
      </Link>

      <div className="grid gap-4 lg:grid-cols-[1.25fr_1fr]">
        <section className="grid items-center gap-8 rounded-[2rem] bg-paper p-6 sm:grid-cols-[minmax(0,15rem)_1fr] md:p-8">
          <div className="dot-grid w-full rounded-[1.75rem] bg-mist px-6 pt-4 pb-6">
            <p className="mb-3 text-center text-xs font-semibold text-graphite">{pub.changed ? "Your draft" : "Live now"}</p>
            <PhoneFrame className="max-w-[12.5rem]">{ready && <ProfileView profile={profile} />}</PhoneFrame>
          </div>
          <div>
            <p className="inline-flex items-center gap-2 rounded-full bg-mist px-3 py-1 text-xs font-semibold">
              <KindIcon kind={profile.kind} className="size-3.5" /> {kind?.name}
            </p>
            <p className="mt-3 text-2xl font-extrabold tracking-tight">{vehicle ? profile.vehicle?.plate : profile.name || account.businessName}</p>
            <p className="mt-1 text-sm text-slate">Template · {getPreset(profile.preset)?.name ?? "Custom"}</p>
            {ready && pub.changed && (
              <div className="mt-5 rounded-2xl border border-ink p-4">
                <p className="text-sm font-bold">{live ? "You have changes that are not live yet" : "Your page is not published yet"}</p>
                <p className="mt-1 text-sm text-slate">{live ? "Visitors still see the last published version." : "Publish to make your QR open this page."}</p>
                <Button
                  size="sm"
                  className="mt-3"
                  disabled={publishing}
                  onClick={async () => {
                    setPublishing(true);
                    const r = await draft.publish();
                    setPublishing(false);
                    setError("error" in r ? r.error : "");
                  }}
                >
                  {live ? "Publish changes" : "Publish"}
                </Button>
                {error && (
                  <p className="mt-2 text-xs font-semibold" role="alert">
                    {error}
                  </p>
                )}
              </div>
            )}
            <div className="mt-6 grid gap-2.5">
              <ButtonLink href="/dashboard/editor">
                <SquarePen className="size-4" /> Edit page
              </ButtonLink>
              {!vehicle && (
                <ButtonLink href="/dashboard/editor#ai" variant="secondary">
                  <AiMark /> Pre-fill with AI
                </ButtonLink>
              )}
              {live && pub.slug && (
                <ButtonLink href={`/p/${pub.slug}`} variant="ghost" target="_blank">
                  View live page <ArrowUpRight className="size-4" />
                </ButtonLink>
              )}
            </div>
          </div>
        </section>

        <div className="grid gap-4">
          <section className="rounded-[2rem] bg-paper p-6 md:p-7">
            <div className="flex items-baseline justify-between">
              <h2 className="text-base font-bold">Setup</h2>
              <span className="text-sm font-semibold text-slate tabular-nums">
                {doneCount}/{checks.length}
              </span>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-cloud">
              <m.span className="block h-full rounded-full bg-ink" initial={{ width: 0 }} animate={{ width: `${(doneCount / checks.length) * 100}%` }} transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }} />
            </div>
            <ul className="mt-5 space-y-3">
              {checks.map((c) => (
                <li key={c.label} className="flex items-center gap-3 text-sm font-medium">
                  <span className={cn("grid size-6 place-items-center rounded-full", c.done ? "bg-ink text-paper" : "border border-line")}>{c.done && <Check className="size-3.5" strokeWidth={3} />}</span>
                  <span className={c.done ? "text-ink" : "text-graphite"}>{c.label}</span>
                </li>
              ))}
            </ul>
          </section>

          <Link href="/dashboard/qr" className="group flex items-center gap-5 rounded-[2rem] bg-paper p-6 transition-shadow hover:shadow-md md:p-7">
            {account.qrId ? (
              <span className="size-20 shrink-0 rounded-2xl border border-line bg-paper p-2">
                <Qr value={qrUrl(account.qrId)} className="w-full" />
              </span>
            ) : (
              <span className="grid size-20 shrink-0 place-items-center rounded-2xl bg-mist">
                <QrCode className="size-7" />
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block text-base font-bold">My QR</span>
              <span className="block truncate text-sm text-slate">{account.qrId ? <span className="font-mono">{formatId(account.qrId)}</span> : "Scan your QR to link it"}</span>
            </span>
            <ArrowRight className="size-5 shrink-0 transition-transform group-hover:translate-x-1" />
          </Link>
        </div>
      </div>
    </DashPage>
  );
}
