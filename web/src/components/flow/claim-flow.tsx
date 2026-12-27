"use client";

import { ArrowRight, Check, Clock, KeyRound, LoaderCircle, MailCheck, PackageCheck, PhoneCall, UserRound } from "lucide-react";
import { AnimatePresence, m, useAnimationControls } from "motion/react";
import Link from "next/link";
import { useId, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { Qr } from "@/components/ui/qr";
import { Turnstile } from "@/components/ui/turnstile";
import { WatchButton } from "@/components/guide/watch-button";
import { brand } from "@/lib/brand";
import { CONSENT_REQUIRED, requestSignup, SIGNUPS_PER_CARD } from "@/lib/claims";
import { cn } from "@/lib/cn";
import { formatId, qrUrl } from "@/lib/codes";
import { customerGuide } from "@/lib/guide/customer";
import { passwordProblem } from "@/lib/password";
import { CardNotice } from "./card-notice";

const steps = ["Sign up", "Approval"];
type Step = "intro" | "signup" | "sent" | "held";

const introSteps = [
  { icon: UserRound, title: "Create your account", line: "Email, password, your name and mobile number" },
  { icon: PhoneCall, title: "The shop checks it", line: "They may call you before they approve" },
  { icon: MailCheck, title: "Approval, then build", line: "We email a code. Sign in and set up your page" },
];

/**
 * What a card in stock opens (/setup/{id} renders it only for those): sign-up (email, password, name,
 * phone, business name) → sent to the owner, who checks the person (for example by calling them)
 * before approving. There is no card code and no other way to sign up. POST /api/claim/signup needs
 * the robot check, and the limits shown here are enforced on the server
 * (docs/qr-claim-implementation-plan.md section 4).
 */
export function ClaimFlow({ qrId }: { qrId: string }) {
  const id = useId();
  const [step, setStep] = useState<Step>("intro");
  const [form, setForm] = useState({ email: "", password: "", password2: "", ownerName: "", businessName: "", phone: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const shake = useAnimationControls();

  const fail = (msg: string) => {
    setError(msg);
    shake.start({ x: [0, -10, 10, -6, 6, 0], transition: { duration: 0.45 } });
  };

  /** Robot-check tokens work once: ask for a new one after every request. */
  const spendToken = () => {
    setToken(null);
    setResetKey((k) => k + 1);
  };

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => (setForm((f) => ({ ...f, [k]: e.target.value })), setError(""));

  const submitSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!form.phone.trim()) return fail("Enter your 10-digit mobile number.");
    const problem = passwordProblem(form.password, { email: form.email, name: form.ownerName, business: form.businessName });
    if (problem) return fail(problem);
    if (form.password !== form.password2) return fail("The two passwords don't match.");
    if (!agreed) return fail(CONSENT_REQUIRED);
    if (!token) return fail("Please complete the robot check and try again.");
    setBusy(true);
    const r = await requestSignup(qrId, { ...form, turnstileToken: token });
    spendToken();
    setBusy(false);
    if ("ok" in r) {
      setStep("sent");
      return;
    }
    if (r.held) return setStep("held");
    fail(r.error);
  };

  if (step === "held") return <CardNotice kind="held" qrId={qrId} />;

  if (step === "intro") {
    return (
      <div>
        <div className="flex items-center gap-4">
          <div className="size-20 shrink-0 rounded-2xl border border-line p-2">
            <Qr value={qrUrl(qrId)} className="w-full" />
          </div>
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-ink px-2.5 py-1 text-[0.6875rem] font-semibold text-paper">
              <PackageCheck className="size-3.5 shrink-0" /> New card
            </span>
            <p className="mt-2 truncate font-mono text-sm font-semibold">{formatId(qrId)}</p>
          </div>
        </div>
        <h1 className="mt-8 text-3xl leading-tight font-extrabold tracking-[-0.03em]">Set up your card.</h1>
        <ol className="mt-7 space-y-2">
          {introSteps.map((s, i) => (
            <li key={s.title} className="flex items-center gap-4 rounded-2xl border border-line p-3.5">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-mist">
                <s.icon className="size-[1.1rem]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold">{s.title}</span>
                <span className="block text-[0.8125rem] text-slate">{s.line}</span>
              </span>
              <span className="text-xs font-semibold text-slate tabular-nums">0{i + 1}</span>
            </li>
          ))}
        </ol>
        <Button size="lg" className="mt-8 w-full" onClick={() => setStep("signup")}>
          Start setup <ArrowRight className="size-4" />
        </Button>
        <div className="mt-2">
          <WatchButton steps={customerGuide} from="c-scan" />
        </div>
        <p className="mt-4 text-center text-xs font-medium text-slate">Only use this page on {brand.domain}</p>
      </div>
    );
  }

  const at = step === "signup" ? 0 : 1;

  return (
    <div>
      <ol className="mb-8 grid grid-cols-2 gap-2" aria-label="Setup progress">
        {steps.map((s, i) => (
          <li key={s} aria-current={i === at ? "step" : undefined}>
            <span className={cn("block h-1 rounded-full transition-colors duration-500", i <= at ? "bg-ink" : "bg-cloud")} />
            <span className={cn("mt-2 flex items-center gap-1 text-xs font-semibold", i <= at ? "text-ink" : "text-slate")}>
              {i < at && <Check className="size-3 shrink-0" strokeWidth={3} />} {s}
            </span>
          </li>
        ))}
      </ol>

      <AnimatePresence mode="wait" initial={false}>
        <m.div key={step} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.28 }}>
          {step === "signup" && (
            <form onSubmit={submitSignup}>
              <span className="grid size-12 place-items-center rounded-full bg-ink text-paper">
                <UserRound className="size-5" />
              </span>
              <h1 className="mt-6 text-3xl leading-tight font-extrabold tracking-[-0.03em]">Create your account</h1>
              <p className="mt-2 text-[0.9375rem] text-slate">The shop checks your details and may call you. Once approved, we email you a code to finish signing in.</p>
              <p className="mt-1 font-mono text-xs font-semibold text-graphite">{formatId(qrId)}</p>
              <m.div animate={shake} className="mt-7 space-y-4">
                <Field label="Email" htmlFor={`${id}-e`}>
                  <Input id={`${id}-e`} type="email" inputMode="email" autoComplete="username" autoCapitalize="none" maxLength={120} value={form.email} onChange={set("email")} placeholder="you@yourshop.in" autoFocus />
                </Field>
                <Field label="Password" htmlFor={`${id}-p1`}>
                  <PasswordInput id={`${id}-p1`} value={form.password} onChange={(v) => (setForm((f) => ({ ...f, password: v })), setError(""))} autoComplete="new-password" meter />
                </Field>
                <Field label="Type the password again" htmlFor={`${id}-p2`}>
                  <PasswordInput id={`${id}-p2`} value={form.password2} onChange={(v) => (setForm((f) => ({ ...f, password2: v })), setError(""))} autoComplete="new-password" />
                </Field>
                <Field label="Your name" htmlFor={`${id}-n`}>
                  <Input id={`${id}-n`} autoComplete="name" maxLength={60} value={form.ownerName} onChange={set("ownerName")} />
                </Field>
                <Field label="Mobile number" htmlFor={`${id}-ph`} hint="The shop may call this number to check it's you.">
                  <Input id={`${id}-ph`} type="tel" inputMode="tel" autoComplete="tel" maxLength={16} value={form.phone} onChange={set("phone")} placeholder="98765 43210" />
                </Field>
                <Field label="Business name" htmlFor={`${id}-b`} hint="Leave it empty for a personal page. Your name is used then.">
                  <Input id={`${id}-b`} autoComplete="organization" maxLength={60} value={form.businessName} onChange={set("businessName")} />
                </Field>
              </m.div>
              <ConsentNotice />
              <label htmlFor={`${id}-consent`} className="mt-4 flex cursor-pointer items-start gap-3 text-sm font-semibold">
                <input
                  id={`${id}-consent`}
                  type="checkbox"
                  checked={agreed}
                  onChange={(e) => (setAgreed(e.target.checked), setError(""))}
                  className="mt-0.5 size-5 shrink-0 cursor-pointer accent-ink"
                />
                <span>I have read the Privacy Notice and agree to the Terms of Use.</span>
              </label>
              <Turnstile action="signup" onToken={setToken} resetKey={resetKey} className="mt-4" />
              <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
                {error}
              </p>
              <Button type="submit" size="lg" className="mt-3 w-full" disabled={busy || !token || !agreed}>
                {busy ? <LoaderCircle className="size-5 animate-spin" /> : "Send for approval"}
              </Button>
              <p className="mt-4 text-center text-xs font-medium text-slate">Each card allows {SIGNUPS_PER_CARD} sign-up requests. Use your real details: the shop checks them.</p>
            </form>
          )}

          {step === "sent" && (
            <div className="flex flex-col items-center py-2 text-center">
              <span className="relative grid size-16 place-items-center rounded-full bg-ink text-paper">
                <span className="absolute inset-0 animate-ripple rounded-full border-2 border-ink" />
                <Clock className="size-7" />
              </span>
              <h1 className="mt-6 text-3xl font-extrabold tracking-[-0.03em]">Waiting for approval</h1>
              <p className="mt-2 text-[0.9375rem] text-slate">Your request has gone to the shop. They may call you to check. You&apos;ll get an email when it&apos;s approved.</p>
              <ul className="mt-6 w-full space-y-2 text-left">
                {[
                  { icon: Check, text: "Account request sent", done: true },
                  { icon: MailCheck, text: "Shop approves, we email you a 6-digit code" },
                  { icon: KeyRound, text: "Sign in, enter the code, set up your page" },
                ].map((r) => (
                  <li key={r.text} className={cn("flex items-center gap-3 rounded-2xl border px-4 py-3 text-sm font-semibold", r.done ? "border-ink" : "border-line text-graphite")}>
                    <span className={cn("grid size-7 shrink-0 place-items-center rounded-full", r.done ? "bg-ink text-paper" : "bg-mist")}>
                      <r.icon className="size-3.5" strokeWidth={r.done ? 3 : 2} />
                    </span>
                    {r.text}
                  </li>
                ))}
              </ul>
              <ButtonLink href="/login" variant="secondary" size="lg" className="mt-6 w-full">
                Go to sign in <ArrowRight className="size-4" />
              </ButtonLink>
              <div className="mt-2 w-full">
                <WatchButton steps={customerGuide} from="c-waiting" label="See what happens next" variant="ghost" />
              </div>
            </div>
          )}
        </m.div>
      </AnimatePresence>
    </div>
  );
}

/**
 * The itemised notice before consent (DPDP Act s. 5(1), DPDP Rules r. 3): each piece of data, why it is
 * asked for, and where to read more, withdraw consent or complain. The full texts open in a new tab so
 * the form keeps what was typed.
 */
function ConsentNotice() {
  const link = "font-semibold text-ink underline underline-offset-2";
  return (
    <section aria-label="What we collect and why" className="mt-6 rounded-2xl bg-mist p-4 text-[0.8125rem] leading-relaxed text-graphite">
      <p className="text-sm font-bold text-ink">What we collect and why</p>
      <ul className="mt-2 list-disc space-y-1 pl-4 marker:text-slate">
        <li>Email and password: to sign you in. The password is stored only as a hash.</li>
        <li>Your name and mobile number: so the shop can check it&apos;s you before approving. They may call you.</li>
        <li>Business name: the name your card is saved under.</li>
        <li>The card ID, the time, your device and a hash of your network address: to stop misuse.</li>
        <li>If you make a Gaadi Hatao page, your name and mobile number are shown on it so people can call you about your car.</li>
      </ul>
      <p className="mt-2">
        Read the{" "}
        <Link href="/privacy" target="_blank" rel="noopener" className={link}>
          Privacy Notice
        </Link>{" "}
        and the{" "}
        <Link href="/terms" target="_blank" rel="noopener" className={link}>
          Terms of Use
        </Link>
        . You can ask us to delete your account at any time from your dashboard, and complain as the Privacy Notice explains.
      </p>
    </section>
  );
}
