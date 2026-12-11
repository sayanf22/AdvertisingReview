"use client";

import { Check, Clock, KeyRound, LoaderCircle, ShieldAlert } from "lucide-react";
import { AnimatePresence, m, useAnimationControls } from "motion/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAttemptLimit } from "@/components/ui/code-input";
import { readOverrides, setCodeState } from "@/lib/admin-store";
import { cn } from "@/lib/cn";
import { formatId, formatSetup, normalizeCode, SETUP_LENGTH } from "@/lib/codes";
import { AccessFlow } from "./access-flow";

const steps = ["Setup code", "Email", "Approval"];

/**
 * Sold QR → setup code (from under the scratch-off panel) → email code → details → owner approval.
 * DEMO: the check runs in the browser. Production: POST /api/claim/code with Turnstile, row lock,
 * per-QR / per-IP / global limits and a constant-time HMAC compare (plan section 4, step 2).
 */
export function SetupCodeForm({ qrId, demoCode }: { qrId: string; demoCode: string }) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [value, setValue] = useState("");
  const [state, setState] = useState<"idle" | "checking" | "error">("idle");
  const [msg, setMsg] = useState("");
  const [blocked, setBlocked] = useState<"pending" | "held" | null>(null);
  const shake = useAnimationControls();
  const limit = useAttemptLimit(5, 60);
  const [fails, setFails] = useState(0);

  useEffect(() => {
    const s = readOverrides()[qrId]?.status;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- demo state lives in localStorage
    if (s === "claim_pending") setBlocked("pending");
    else if (s === "held") setBlocked("held");
  }, [qrId]);

  const verify = (e: React.FormEvent) => {
    e.preventDefault();
    if (value.length < SETUP_LENGTH || limit.lockedFor > 0) return;
    setState("checking");
    window.setTimeout(() => {
      if (value === demoCode) {
        setState("idle");
        setStep(1);
        return;
      }
      const total = fails + 1;
      setFails(total);
      if (total >= 10) {
        setCodeState(qrId, "held", {}, "sold");
        setBlocked("held");
        return;
      }
      const locked = limit.fail();
      setState("error");
      setValue("");
      shake.start({ x: [0, -10, 10, -6, 6, 0], transition: { duration: 0.45 } });
      setMsg(locked ? "Too many tries. Locked for a while." : "That code doesn't match.");
    }, 800);
  };

  if (blocked) {
    return (
      <div className="flex flex-col items-center py-2 text-center">
        <span className="grid size-14 place-items-center rounded-full bg-mist">{blocked === "held" ? <ShieldAlert className="size-6" /> : <Clock className="size-6" />}</span>
        <h1 className="mt-5 text-2xl font-extrabold tracking-tight">{blocked === "held" ? "On hold" : "Waiting for approval"}</h1>
        <p className="mt-2 max-w-xs text-[0.9375rem] text-slate">
          {blocked === "held" ? "Too many wrong codes. This QR is on hold until the shop checks it." : "The shop is reviewing this QR's setup. You'll get an email."}
        </p>
        <p className="mt-6 rounded-full bg-mist px-3 py-1 font-mono text-xs font-semibold">{formatId(qrId)}</p>
      </div>
    );
  }

  return (
    <div>
      <ol className="mb-8 grid grid-cols-3 gap-2" aria-label="Setup progress">
        {steps.map((s, i) => (
          <li key={s}>
            <span className={cn("block h-1 rounded-full transition-colors duration-500", i <= step ? "bg-ink" : "bg-cloud")} />
            <span className={cn("mt-2 flex items-center gap-1 text-xs font-semibold", i <= step ? "text-ink" : "text-slate")}>
              {i < step && <Check className="size-3" strokeWidth={3} />} {s}
            </span>
          </li>
        ))}
      </ol>

      <AnimatePresence mode="wait" initial={false}>
        {step === 0 ? (
          <m.form key="code" exit={{ opacity: 0, x: -16 }} onSubmit={verify}>
            <span className="grid size-12 place-items-center rounded-full bg-mist">
              <KeyRound className="size-5" />
            </span>
            <h1 className="mt-6 text-3xl leading-tight font-extrabold tracking-[-0.03em]">Enter setup code</h1>
            <p className="mt-2 text-[0.9375rem] text-slate">Scratch the panel on the back of your card.</p>
            <p className="mt-1 font-mono text-xs font-semibold text-graphite">{formatId(qrId)}</p>

            <m.div animate={shake} className="mt-7">
              <input
                value={value.length > 5 ? formatSetup(value) : value}
                onChange={(e) => {
                  setValue(normalizeCode(e.target.value).slice(0, SETUP_LENGTH));
                  if (state === "error") setState("idle");
                }}
                disabled={limit.lockedFor > 0}
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                maxLength={SETUP_LENGTH + 1}
                placeholder="XXXXX-XXXXX"
                aria-label="Setup code"
                className={cn(
                  "h-16 w-full rounded-2xl border-2 bg-paper px-4 text-center font-mono text-2xl font-bold tracking-[0.18em] uppercase outline-none transition-colors placeholder:text-steel focus:border-ink disabled:opacity-50",
                  state === "error" ? "border-ink/70 bg-mist" : value ? "border-ink" : "border-line",
                )}
              />
            </m.div>
            <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
              {limit.lockedFor > 0 ? `Locked. Try again in ${limit.lockedFor}s.` : state === "error" ? `${msg} ${limit.attemptsLeft} tries left.` : ""}
            </p>
            <Button type="submit" size="lg" className="mt-4 w-full" disabled={value.length < SETUP_LENGTH || state === "checking" || limit.lockedFor > 0}>
              {state === "checking" ? <LoaderCircle className="size-5 animate-spin" /> : "Verify"}
            </Button>
            <div className="mt-6 flex items-center justify-between gap-3 rounded-2xl bg-mist px-4 py-3">
              <span className="text-xs font-medium text-graphite">Demo setup code</span>
              <button type="button" onClick={() => setValue(demoCode)} className="font-mono text-sm font-bold tracking-[0.12em] hover:underline">
                {formatSetup(demoCode)}
              </button>
            </div>
          </m.form>
        ) : (
          <m.div key="email" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }}>
            <AccessFlow
              qrId={qrId}
              onSignedIn={() => {
                setStep(2);
                router.replace("/dashboard");
              }}
              onPending={() => setStep(2)}
            />
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
