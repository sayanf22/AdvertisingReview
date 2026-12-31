"use client";

import { LoaderCircle, ShieldCheck, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { createContext, useCallback, useContext, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { api, ApiError, errorText } from "@/lib/api";

/**
 * Console step-up (D21, console accounts D3). Sensitive console actions (approve, resend code, export,
 * replace card, add passkey, role changes) answer 403 {code: "step_up_required"} without a fresh
 * password check. `withStepUp(fn)` runs the action; on that answer it asks for the password, posts it to
 * /api/owner/step-up (valid 10 minutes for this session) and runs the action once more.
 * Cancelling throws StepUpCancelled, which callers ignore.
 */

export class StepUpCancelled extends Error {
  constructor() {
    super("Cancelled.");
    this.name = "StepUpCancelled";
  }
}

export const isStepUpCancelled = (error: unknown) => error instanceof StepUpCancelled;

export const isStepUpRequired = (error: unknown) => error instanceof ApiError && error.status === 403 && error.code === "step_up_required";

type WithStepUp = <T>(action: () => Promise<T>) => Promise<T>;

const StepUpContext = createContext<WithStepUp | null>(null);

export function useStepUp(): WithStepUp {
  const ctx = useContext(StepUpContext);
  if (!ctx) throw new Error("useStepUp must be used inside StepUpProvider");
  return ctx;
}

export function StepUpProvider({ children }: { children: React.ReactNode }) {
  const [asking, setAsking] = useState<{ resolve: (ok: boolean) => void } | null>(null);

  const withStepUp = useCallback<WithStepUp>(async (action) => {
    try {
      return await action();
    } catch (error) {
      if (!isStepUpRequired(error)) throw error;
      const ok = await new Promise<boolean>((resolve) => setAsking({ resolve }));
      if (!ok) throw new StepUpCancelled();
      return action();
    }
  }, []);

  const finish = (ok: boolean) => {
    asking?.resolve(ok);
    setAsking(null);
  };

  return (
    <StepUpContext.Provider value={withStepUp}>
      {children}
      <AnimatePresence>{asking && <StepUpDialog onDone={() => finish(true)} onCancel={() => finish(false)} />}</AnimatePresence>
    </StepUpContext.Provider>
  );
}

function StepUpDialog({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const id = useId();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/owner/step-up", { method: "POST", body: { password } });
      onDone();
    } catch (err) {
      setPassword("");
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <m.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[70] grid place-items-end bg-ink/50 backdrop-blur-sm sm:place-items-center sm:p-4"
      onClick={onCancel}
    >
      <m.form
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 30, opacity: 0 }}
        transition={{ type: "spring", stiffness: 280, damping: 28 }}
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="step-up-title"
        className="w-full rounded-t-[2rem] bg-paper p-6 sm:max-w-md sm:rounded-[2rem] sm:p-8"
      >
        <div className="flex items-start justify-between gap-3">
          <span className="grid size-12 place-items-center rounded-full bg-ink text-paper">
            <ShieldCheck className="size-6" />
          </span>
          <button type="button" onClick={onCancel} aria-label="Close" className="grid size-9 place-items-center rounded-full hover:bg-mist">
            <X className="size-5" />
          </button>
        </div>
        <h2 id="step-up-title" className="mt-5 text-2xl font-extrabold tracking-tight">
          Confirm it&apos;s you
        </h2>
        <p className="mt-2 text-sm text-graphite">Enter your password. It covers sensitive actions for the next 10 minutes.</p>
        <Field label="Password" htmlFor={`${id}-pw`} className="mt-6">
          <Input
            id={`${id}-pw`}
            type="password"
            autoComplete="current-password"
            maxLength={128}
            value={password}
            onChange={(e) => (setPassword(e.target.value), setError(""))}
            autoFocus
          />
        </Field>
        <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
          {error}
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !password}>
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : "Confirm"}
          </Button>
        </div>
      </m.form>
    </m.div>
  );
}
