"use client";

import { Check, Clock, Mail, MailCheck, Nfc, ScanLine } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { Fragment, useEffect, useRef, useState } from "react";
import { ProfileView } from "@/components/templates/profile-view";
import { AiMark } from "@/components/ui/ai-mark";
import { LinkIcon } from "@/components/ui/link-icon";
import { PhoneFrame, SMALL_DESIGN_WIDTH } from "@/components/ui/phone-frame";
import { Qr } from "@/components/ui/qr";
import { cn } from "@/lib/cn";
import type { Profile } from "@/lib/types";

const STEP_MS = 4800;
const ease = [0.22, 1, 0.36, 1] as const;

const steps = [
  { title: "Scan", line: "Scan the QR or tap the NFC card." },
  { title: "Request", line: "Send the email you gave at the shop, and your details." },
  { title: "Approve", line: "The shop approves. Enter the emailed setup code and create a password." },
  { title: "Build", line: "Add your links. AI fills the rest." },
  { title: "Live", line: "The same QR now opens your page." },
];

const lanes = [
  { who: "Owner", what: "Creates QR codes, approves requests" },
  { who: "Client", what: "Prints, adds NFC, hands out", dashed: true },
  { who: "Shopkeeper", what: "Scans, requests, enters the code, goes live" },
];

export function HowItWorks({ profile, qrValue }: { profile: Profile; qrValue: string }) {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let visible = false;
    const update = () => setPaused(!visible || document.hidden);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      update();
    }, { threshold: 0.35 });
    io.observe(el);
    document.addEventListener("visibilitychange", update);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  const next = () => setActive((i) => (i + 1) % steps.length);

  return (
    <section id="how" className="section-y scroll-mt-16">
      <div className="wrap">
        <div className="max-w-2xl">
          <p className="eyebrow text-slate">How it works</p>
          <h2 className="mt-4 text-4xl leading-[1.05] font-extrabold tracking-[-0.03em] md:text-5xl xl:text-6xl">
            From scan to live page.
          </h2>
        </div>

        <div ref={ref} className="mt-12 grid gap-8 md:mt-16 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
          {/* Steps */}
          <ol className="order-2 grid grid-cols-5 gap-1.5 sm:gap-2 lg:order-1 lg:flex lg:flex-col lg:justify-center lg:gap-2">
            {steps.map((s, i) => {
              const isActive = i === active;
              return (
                <li key={s.title}>
                  <button
                    type="button"
                    onClick={() => setActive(i)}
                    aria-current={isActive ? "step" : undefined}
                    className={cn(
                      "group w-full rounded-2xl text-left transition-colors duration-300 lg:rounded-3xl lg:px-6 lg:py-5",
                      isActive ? "lg:bg-mist" : "lg:hover:bg-mist/60",
                    )}
                  >
                    <span className="relative block h-1 overflow-hidden rounded-full bg-cloud lg:hidden">
                      <Bar index={i} active={active} paused={paused} reduce={!!reduce} onDone={next} />
                    </span>
                    <span className="mt-3 flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3 lg:mt-0">
                      <span className={cn("text-[0.6875rem] font-semibold tabular-nums sm:text-xs", isActive ? "text-ink" : "text-slate")}>
                        0{i + 1}
                      </span>
                      <span
                        className={cn(
                          "text-xs font-bold transition-colors sm:text-base lg:text-2xl",
                          isActive ? "text-ink" : "text-slate",
                        )}
                      >
                        {s.title}
                      </span>
                    </span>
                    <span
                      className={cn(
                        "mt-2 hidden pl-8 text-[0.9375rem] leading-relaxed lg:block",
                        isActive ? "text-graphite" : "text-slate",
                      )}
                    >
                      {s.line}
                    </span>
                    <span className="relative mt-5 ml-8 hidden h-1 overflow-hidden rounded-full bg-cloud lg:block">
                      <Bar index={i} active={active} paused={paused} reduce={!!reduce} onDone={next} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>

          {/* Stage */}
          <div className="order-1 lg:order-2">
            <div className="dot-grid relative overflow-hidden rounded-[2rem] bg-mist px-6 py-10 md:rounded-[2.5rem] md:py-14">
              <AnimatePresence mode="wait">
                <m.span
                  key={active}
                  initial={{ opacity: 0, y: 30 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -30 }}
                  transition={{ duration: 0.5, ease }}
                  aria-hidden
                  className="absolute top-4 left-6 text-[6rem] leading-none font-extrabold tracking-tighter text-cloud select-none md:top-6 md:left-10 md:text-[9rem]"
                >
                  0{active + 1}
                </m.span>
              </AnimatePresence>

              <div className="relative">
                <PhoneFrame className="max-w-[14rem] sm:max-w-[15.5rem] md:max-w-[17rem]" designWidth={SMALL_DESIGN_WIDTH}>
                  <AnimatePresence mode="wait">
                    <m.div
                      key={active}
                      initial={{ opacity: 0, y: 24, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -16, scale: 0.98 }}
                      transition={{ duration: 0.45, ease }}
                      className="h-full"
                    >
                      {active === 0 && <ScanScene qrValue={qrValue} />}
                      {active === 1 && <RequestScene />}
                      {active === 2 && <ApproveScene />}
                      {active === 3 && <BuildScene profile={profile} />}
                      {active === 4 && <LiveScene profile={profile} />}
                    </m.div>
                  </AnimatePresence>
                </PhoneFrame>
              </div>

              <AnimatePresence mode="wait">
                <m.p
                  key={active}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.35 }}
                  className="relative mt-8 text-center text-[0.9375rem] font-medium text-graphite lg:hidden"
                >
                  {steps[active].line}
                </m.p>
              </AnimatePresence>
            </div>
          </div>
        </div>

        {/* Who does what */}
        <div className="mt-10 grid gap-3 sm:grid-cols-3 md:mt-14">
          {lanes.map((l, i) => (
            <div
              key={l.who}
              className={cn(
                "flex items-center gap-4 rounded-2xl border p-4 md:p-5",
                l.dashed ? "border-dashed border-steel" : "border-line",
              )}
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-ink text-sm font-bold text-paper">
                {i + 1}
              </span>
              <span>
                <span className="block text-sm font-bold">{l.who}</span>
                <span className="block text-sm text-slate">{l.what}</span>
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Bar({
  index,
  active,
  paused,
  reduce,
  onDone,
}: {
  index: number;
  active: number;
  paused: boolean;
  reduce: boolean;
  onDone: () => void;
}) {
  if (index < active) return <span className="absolute inset-0 rounded-full bg-ink/35" />;
  if (index > active) return null;
  if (reduce) return <span className="absolute inset-0 rounded-full bg-ink" />;
  return (
    <span
      key={active}
      className="progress-fill absolute inset-0 rounded-full bg-ink"
      style={{ "--step-duration": `${STEP_MS}ms`, animationPlayState: paused ? "paused" : "running" } as React.CSSProperties}
      onAnimationEnd={onDone}
    />
  );
}

/* ---------- Scenes ---------- */

function SceneTitle({ icon, title, sub }: { icon: React.ReactNode; title: string; sub: string }) {
  return (
    <div className="flex flex-col items-center text-center">
      <span className="grid size-11 place-items-center rounded-full bg-mist">{icon}</span>
      <p className="mt-3 text-[0.9375rem] font-bold">{title}</p>
      <p className="mt-0.5 text-xs text-slate">{sub}</p>
    </div>
  );
}

function ScanScene({ qrValue }: { qrValue: string }) {
  return (
    <div className="flex h-full flex-col items-center px-5 pt-12 pb-6">
      <SceneTitle icon={<ScanLine className="size-5" />} title="Scan the code" sub="Camera or NFC tap" />
      <div className="relative mt-6 w-full max-w-[11rem] p-3">
        {["top-0 left-0 border-t-2 border-l-2 rounded-tl-xl", "top-0 right-0 border-t-2 border-r-2 rounded-tr-xl", "bottom-0 left-0 border-b-2 border-l-2 rounded-bl-xl", "right-0 bottom-0 border-r-2 border-b-2 rounded-br-xl"].map((c) => (
          <span key={c} className={cn("absolute size-6 border-ink", c)} />
        ))}
        <Qr value={qrValue} className="w-full" />
        <span
          className="absolute inset-x-1 top-2 h-0.5 animate-scan rounded-full bg-ink shadow-[0_0_12px_2px_rgb(10_10_10/0.35)]"
          style={{ "--scan-distance": "9.5rem" } as React.CSSProperties}
        />
      </div>
      <div className="mt-6 flex items-center gap-3 rounded-full border border-line py-1.5 pr-4 pl-1.5">
        <span className="relative grid size-8 place-items-center rounded-full bg-ink text-paper">
          <span className="absolute inset-0 animate-ripple rounded-full border border-ink" />
          <Nfc className="size-4" />
        </span>
        <span className="text-xs font-semibold">or tap NFC</span>
      </div>
      <m.span
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 2, duration: 0.4 }}
        className="mt-auto inline-flex items-center gap-1.5 rounded-full bg-ink px-3.5 py-2 text-xs font-semibold text-paper"
      >
        <Check className="size-3.5" strokeWidth={3} /> QR found
      </m.span>
    </div>
  );
}

const typedEmail = "you@yourshop.in";

function RequestScene() {
  return (
    <div className="flex h-full flex-col px-5 pt-12 pb-6">
      <SceneTitle icon={<Mail className="size-5" />} title="Request your page" sub="Email and business details" />
      <div className="mt-6 space-y-2.5">
        <div className="rounded-xl border border-ink px-3 py-2">
          <p className="text-[0.5625rem] font-semibold text-slate">Email</p>
          <p className="h-4 text-xs font-semibold">
            {typedEmail.split("").map((ch, i) => (
              <m.span key={i} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 + i * 0.05 }}>
                {ch}
              </m.span>
            ))}
          </p>
        </div>
        {[
          { label: "Your name", w: "58%", delay: 1.2 },
          { label: "Business", w: "72%", delay: 1.55 },
        ].map((f) => (
          <div key={f.label} className="rounded-xl border border-line px-3 py-2">
            <p className="text-[0.5625rem] font-semibold text-slate">{f.label}</p>
            <m.span initial={{ width: 0 }} animate={{ width: f.w }} transition={{ delay: f.delay, duration: 0.5, ease }} className="mt-1.5 block h-2 rounded-full bg-cloud" />
          </div>
        ))}
      </div>
      <div className="relative mt-4 h-10">
        <m.span
          initial={{ opacity: 1 }}
          animate={{ opacity: 0, scale: 0.96 }}
          transition={{ delay: 2.4, duration: 0.25 }}
          className="absolute inset-0 grid place-items-center rounded-full bg-ink text-xs font-semibold text-paper"
        >
          Send for approval
        </m.span>
        <m.span
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 2.55, type: "spring", stiffness: 320, damping: 20 }}
          className="absolute inset-0 flex items-center justify-center gap-1.5 rounded-full border border-ink text-xs font-semibold"
        >
          <Check className="size-3.5" strokeWidth={3} /> Request sent
        </m.span>
      </div>
      <m.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 2.9, duration: 0.4 }}
        className="mt-auto flex items-center gap-2.5 rounded-2xl bg-mist p-3"
      >
        <span className="relative grid size-8 shrink-0 place-items-center rounded-full bg-ink text-paper">
          <span className="absolute inset-0 animate-ripple rounded-full border border-ink" />
          <Clock className="size-4" />
        </span>
        <span className="text-[0.6875rem] leading-snug font-semibold">Waiting for the shop to approve</span>
      </m.div>
    </div>
  );
}

const setupCode = ["K", "7", "M", "2", "9", "P", "Q", "X"];

function ApproveScene() {
  return (
    <div className="flex h-full flex-col items-center px-5 pt-12 pb-6">
      <SceneTitle icon={<MailCheck className="size-5" />} title="Approved" sub="Your setup code is in your email" />
      <m.div
        initial={{ opacity: 0, y: -16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.3, duration: 0.45, ease }}
        className="mt-5 w-full rounded-2xl border border-line bg-paper p-3 shadow-sm"
      >
        <div className="flex items-center gap-2">
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-ink text-paper">
            <Mail className="size-3" />
          </span>
          <span className="min-w-0">
            <span className="block text-[0.625rem] font-bold">Your page is approved</span>
            <span className="block text-[0.5625rem] text-slate">Setup code: K7M2-9PQX</span>
          </span>
        </div>
      </m.div>
      <div className="mt-5 flex w-full items-center gap-1">
        {setupCode.map((d, i) => (
          <Fragment key={i}>
            {i === 4 && <span className="w-1.5 shrink-0 text-center text-xs font-bold text-slate">-</span>}
            <m.span
              initial={{ backgroundColor: "#ffffff", color: "#0a0a0a", borderColor: "#e3e3e3" }}
              animate={{ backgroundColor: "#0a0a0a", color: "#ffffff", borderColor: "#0a0a0a" }}
              transition={{ delay: 2.9, duration: 0.35 }}
              className="grid aspect-[0.75] min-w-0 flex-1 place-items-center rounded-md border font-mono text-sm font-bold"
            >
              <m.span initial={{ opacity: 0, y: 8, scale: 0.6 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ delay: 1.1 + i * 0.2, type: "spring", stiffness: 420, damping: 22 }}>
                {d}
              </m.span>
            </m.span>
          </Fragment>
        ))}
      </div>
      <m.div
        initial={{ scale: 0, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ delay: 3.2, type: "spring", stiffness: 300, damping: 18 }}
        className="mt-6 grid size-14 place-items-center rounded-full bg-ink text-paper"
      >
        <Check className="size-7" strokeWidth={3} />
      </m.div>
      <m.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 3.4 }} className="mt-2.5 text-sm font-bold">
        Code accepted
      </m.p>
      <m.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 3.55 }} className="text-xs text-slate">
        Next: create your password
      </m.p>
    </div>
  );
}


function BuildScene({ profile }: { profile: Profile }) {
  const name = profile.name;
  return (
    <div className="flex h-full flex-col px-4 pt-11 pb-5">
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold">Your profile</p>
        <m.span
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 1.6 }}
          className="inline-flex items-center gap-1 rounded-full bg-ink px-2.5 py-1 text-[0.625rem] font-semibold text-paper"
        >
          <AiMark /> Pre-filled
        </m.span>
      </div>

      <div className="mt-4 flex items-center gap-3 rounded-2xl border border-line p-3">
        <m.span
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ delay: 0.2, type: "spring", stiffness: 300, damping: 18 }}
          className="grid size-11 shrink-0 place-items-center rounded-full bg-ink text-sm font-bold text-paper"
        >
          {profile.initials}
        </m.span>
        <div className="min-w-0 flex-1">
          <p className="text-[0.625rem] font-semibold text-slate">Business name</p>
          <p className="truncate text-sm font-bold">
            {name.split("").map((ch, i) => (
              <m.span key={i} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.4 + i * 0.05 }}>
                {ch}
              </m.span>
            ))}
          </p>
        </div>
      </div>

      <div className="mt-3 rounded-2xl border border-line p-3">
        <p className="text-[0.625rem] font-semibold text-slate">About</p>
        {[100, 92, 64].map((w, i) => (
          <m.span
            key={w}
            initial={{ width: 0 }}
            animate={{ width: `${w}%` }}
            transition={{ delay: 1.2 + i * 0.25, duration: 0.6, ease }}
            className="mt-2 block h-2 rounded-full bg-cloud"
          />
        ))}
      </div>

      <div className="mt-3 space-y-2">
        {profile.links.slice(0, 3).map((l, i) => (
          <m.div
            key={l.id}
            initial={{ opacity: 0, x: 30 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 2 + i * 0.22, duration: 0.45, ease }}
            className="flex items-center gap-2.5 rounded-full border border-line py-1.5 pr-3 pl-1.5"
          >
            <span className="grid size-7 place-items-center rounded-full bg-mist">
              <LinkIcon kind={l.kind} className="size-3.5" />
            </span>
            <span className="text-xs font-semibold">{l.label}</span>
            <Check className="ml-auto size-3.5" strokeWidth={3} />
          </m.div>
        ))}
      </div>

      <div className="mt-auto grid grid-cols-3 gap-2 pt-3">
        {[0, 1, 2].map((t) => (
          <m.span
            key={t}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0, borderColor: t === 0 ? "#0a0a0a" : "#e3e3e3" }}
            transition={{ delay: 2.8 + t * 0.1 }}
            className="flex aspect-[0.8] flex-col items-center justify-center gap-1 rounded-xl border-2 bg-paper"
          >
            <span className={cn("size-3.5 rounded-full", t === 0 ? "bg-ink" : "bg-cloud")} />
            <span className="h-1 w-6 rounded-full bg-cloud" />
            <span className="h-1 w-4 rounded-full bg-cloud" />
          </m.span>
        ))}
      </div>
    </div>
  );
}

function LiveScene({ profile }: { profile: Profile }) {
  return (
    <div className="relative h-full overflow-hidden">
      <div style={{ width: 390, height: "150%", transform: `scale(${SMALL_DESIGN_WIDTH / 390})`, transformOrigin: "0 0" }}>
        <ProfileView profile={profile} />
      </div>
      <m.span
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.8, duration: 0.4 }}
        className="absolute top-8 right-3 z-20 inline-flex items-center gap-1.5 rounded-full bg-ink px-2.5 py-1 text-[0.625rem] font-semibold text-paper"
      >
        <span className="size-1.5 animate-pulse-dot rounded-full bg-paper" /> Live
      </m.span>
    </div>
  );
}
