"use client";

import { m, useAnimationControls } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

/** Six separate digit boxes with paste, arrows and backspace support. */
export function CodeInput({
  value,
  onChange,
  error,
  disabled,
  shakeKey,
  label = "Code",
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  error?: boolean;
  disabled?: boolean;
  shakeKey?: number;
  label?: string;
  autoFocus?: boolean;
}) {
  const LENGTH = 6;
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const shake = useAnimationControls();
  const digits = Array.from({ length: LENGTH }, (_, i) => value[i] ?? "");

  useEffect(() => {
    if (shakeKey) shake.start({ x: [0, -10, 10, -6, 6, 0], transition: { duration: 0.45 } });
  }, [shakeKey, shake]);

  useEffect(() => {
    if (autoFocus) refs.current[0]?.focus();
  }, [autoFocus]);

  const focus = (i: number) => refs.current[Math.max(0, Math.min(LENGTH - 1, i))]?.focus();

  const put = (i: number, raw: string) => {
    const clean = raw.replace(/\D/g, "");
    const next = [...digits];
    if (!clean) {
      next[i] = "";
      onChange(next.join(""));
      return;
    }
    clean
      .split("")
      .slice(0, LENGTH - i)
      .forEach((ch, k) => (next[i + k] = ch));
    onChange(next.join("").slice(0, LENGTH));
    focus(i + clean.length);
  };

  return (
    <m.div animate={shake} className="grid grid-cols-6 gap-2" role="group" aria-label={label}>
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          value={d}
          disabled={disabled}
          onChange={(e) => put(i, e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !digits[i]) focus(i - 1);
            if (e.key === "ArrowLeft") focus(i - 1);
            if (e.key === "ArrowRight") focus(i + 1);
          }}
          onFocus={(e) => e.target.select()}
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          aria-label={`${label} digit ${i + 1}`}
          maxLength={LENGTH}
          className={cn(
            "aspect-[0.82] w-full rounded-xl border-2 bg-paper text-center text-2xl font-bold transition-colors outline-none focus:border-ink disabled:opacity-50",
            error ? "border-ink/70 bg-mist" : d ? "border-ink" : "border-line",
          )}
        />
      ))}
    </m.div>
  );
}

/**
 * Demo of attempt limiting: after `max` failures, lock for `seconds`.
 * The real limit is enforced on the server (per code, per account and per IP).
 */
export function useAttemptLimit(max = 5, seconds = 60) {
  const [fails, setFails] = useState(0);
  const [lockedFor, setLockedFor] = useState(0);

  useEffect(() => {
    if (lockedFor <= 0) return;
    const t = window.setTimeout(() => setLockedFor((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [lockedFor]);

  const fail = () => {
    const n = fails + 1;
    if (n >= max) {
      setFails(0);
      setLockedFor(seconds);
      return true;
    }
    setFails(n);
    return false;
  };

  return { lockedFor, attemptsLeft: max - fails, fail, reset: () => setFails(0) };
}

/** Builds a fresh 6-digit demo code. A real code is generated and emailed by the server. */
export function demoCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}
