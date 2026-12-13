"use client";

import { Check, Clock, KeyRound, LoaderCircle, MailCheck, ShieldAlert, UserRound } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { qrState, requestClaim } from "@/lib/claims";
import { cn } from "@/lib/cn";
import { formatId } from "@/lib/codes";
import { ActivateForm } from "./activate-form";

const steps = ["Your details", "Approval", "Setup code"];
type Step = 0 | 1 | 2 | "held" | "closed";

/**
 * Sold QR → email and details → owner approval → setup code emailed → enter code → build the page.
 * Nothing secret is printed on the card. Production: POST /api/claim/request (Turnstile, per-IP and
 * per-QR limits), then POST /api/claim/activate (docs/qr-claim-implementation-plan.md section 4).
 */
export function ClaimFlow({ qrId }: { qrId: string }) {
  const id = useId();
  const router = useRouter();
  const [step, setStep] = useState<Step>(0);
  const [form, setForm] = useState({ email: "", ownerName: "", businessName: "", phone: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState("");

  useEffect(() => {
    const s = qrState(qrId);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- demo state lives in localStorage
    if (s === "claim_pending") setStep(1);
    else if (s === "approved") setStep(2);
    else if (s === "held") setStep("held");
    else if (s !== "sold") setStep("closed");
  }, [qrId]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    window.setTimeout(() => {
      setBusy(false);
      const r = requestClaim(qrId, form);
      if ("error" in r) return setError(r.error);
      setError("");
      setSentTo(form.email.trim().toLowerCase());
      setStep(1);
    }, 600);
  };

  if (step === "held" || step === "closed") {
    return (
      <div className="flex flex-col items-center py-2 text-center">
        <span className="grid size-14 place-items-center rounded-full bg-mist">
          <ShieldAlert className="size-6" />
        </span>
        <h1 className="mt-5 text-2xl font-extrabold tracking-tight">{step === "held" ? "On hold" : "Can't be set up"}</h1>
        <p className="mt-2 max-w-xs text-[0.9375rem] text-slate">
          {step === "held" ? "This QR is on hold until the shop checks it. Please contact the shop." : "This QR is already linked or no longer available. Please contact the shop."}
        </p>
        <p className="mt-6 rounded-full bg-mist px-3 py-1 font-mono text-xs font-semibold">{formatId(qrId)}</p>
      </div>
    );
  }

  return (
    <div>
      <ol className="mb-8 grid grid-cols-3 gap-2" aria-label="Setup progress">
        {steps.map((s, i) => (
          <li key={s} aria-current={i === step ? "step" : undefined}>
            <span className={cn("block h-1 rounded-full transition-colors duration-500", i <= step ? "bg-ink" : "bg-cloud")} />
            <span className={cn("mt-2 flex items-center gap-1 text-xs font-semibold", i <= step ? "text-ink" : "text-slate")}>
              {i < step && <Check className="size-3" strokeWidth={3} />} {s}
            </span>
          </li>
        ))}
      </ol>

      <AnimatePresence mode="wait" initial={false}>
        <m.div key={step} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.28 }}>
          {step === 0 && (
            <form onSubmit={submit}>
              <span className="grid size-12 place-items-center rounded-full bg-mist">
                <UserRound className="size-5" />
              </span>
              <h1 className="mt-6 text-3xl leading-tight font-extrabold tracking-[-0.03em]">Request your page</h1>
              <p className="mt-2 text-[0.9375rem] text-slate">The shop checks these details. Once approved, we email you a setup code.</p>
              <p className="mt-1 font-mono text-xs font-semibold text-graphite">{formatId(qrId)}</p>
              <div className="mt-7 space-y-4">
                <Field label="Email" htmlFor={`${id}-e`}>
                  <Input id={`${id}-e`} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" maxLength={120} value={form.email} onChange={set("email")} placeholder="you@yourshop.in" />
                </Field>
                <Field label="Your name" htmlFor={`${id}-n`}>
                  <Input id={`${id}-n`} autoComplete="name" maxLength={60} value={form.ownerName} onChange={set("ownerName")} />
                </Field>
                <Field label="Business or page name" htmlFor={`${id}-b`}>
                  <Input id={`${id}-b`} autoComplete="organization" maxLength={60} value={form.businessName} onChange={set("businessName")} />
                </Field>
                <Field label="Phone" htmlFor={`${id}-p`} hint="Optional">
                  <Input id={`${id}-p`} type="tel" inputMode="tel" autoComplete="tel" maxLength={16} value={form.phone} onChange={set("phone")} />
                </Field>
              </div>
              <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
                {error}
              </p>
              <Button type="submit" size="lg" className="mt-3 w-full" disabled={busy}>
                {busy ? <LoaderCircle className="size-5 animate-spin" /> : "Send for approval"}
              </Button>
            </form>
          )}

          {step === 1 && (
            <div className="flex flex-col items-center py-2 text-center">
              <span className="relative grid size-16 place-items-center rounded-full bg-ink text-paper">
                <span className="absolute inset-0 animate-ripple rounded-full border-2 border-ink" />
                <Clock className="size-7" />
              </span>
              <h1 className="mt-6 text-3xl font-extrabold tracking-[-0.03em]">Waiting for approval</h1>
              <p className="mt-2 text-[0.9375rem] text-slate">
                {sentTo ? (
                  <>
                    When the shop approves it, we&apos;ll email a setup code to <span className="font-semibold text-ink">{sentTo}</span>.
                  </>
                ) : (
                  "This QR has a request waiting for the shop. The setup code is emailed after approval."
                )}
              </p>
              <ul className="mt-6 w-full space-y-2 text-left">
                {[
                  { icon: Check, text: "Request sent", done: true },
                  { icon: MailCheck, text: "Shop approves, setup code emailed" },
                  { icon: KeyRound, text: "Enter the code, then build your page" },
                ].map((r) => (
                  <li key={r.text} className={cn("flex items-center gap-3 rounded-2xl border px-4 py-3 text-sm font-semibold", r.done ? "border-ink" : "border-line text-graphite")}>
                    <span className={cn("grid size-7 shrink-0 place-items-center rounded-full", r.done ? "bg-ink text-paper" : "bg-mist")}>
                      <r.icon className="size-3.5" strokeWidth={r.done ? 3 : 2} />
                    </span>
                    {r.text}
                  </li>
                ))}
              </ul>
              <Button size="lg" variant="secondary" className="mt-6 w-full" onClick={() => setStep(2)}>
                <KeyRound className="size-4" /> I have my setup code
              </Button>
            </div>
          )}

          {step === 2 && <ActivateForm email={sentTo || undefined} onDone={() => router.replace("/dashboard")} />}
        </m.div>
      </AnimatePresence>
    </div>
  );
}
