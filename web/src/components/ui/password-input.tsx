"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { PASSWORD_MAX, PASSWORD_MIN, passwordStrength } from "@/lib/password";
import { inputClass } from "./field";

const labels = ["", "Weak", "Fair", "Good", "Strong"];

/** Password box with show/hide. `meter` adds a strength bar and the length rule (for new passwords). */
export function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  meter,
  autoFocus,
  label,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: "current-password" | "new-password";
  meter?: boolean;
  autoFocus?: boolean;
  label?: string;
}) {
  const [show, setShow] = useState(false);
  const s = passwordStrength(value);
  const len = [...value].length;
  return (
    <div>
      <div className="relative">
        <input
          id={id}
          type={show ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoFocus={autoFocus}
          maxLength={PASSWORD_MAX}
          aria-label={label}
          aria-describedby={meter ? `${id}-rule` : undefined}
          className={cn(inputClass, "pr-12")}
        />
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          aria-label={show ? "Hide password" : "Show password"}
          aria-pressed={show}
          className="absolute top-1/2 right-1.5 grid size-9 -translate-y-1/2 place-items-center rounded-lg text-graphite hover:bg-mist hover:text-ink"
        >
          {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
      {meter && (
        <div className="mt-2.5">
          <div className="grid grid-cols-4 gap-1.5" aria-hidden>
            {[1, 2, 3, 4].map((i) => (
              <span key={i} className={cn("h-1 rounded-full transition-colors", i <= s ? "bg-ink" : "bg-cloud")} />
            ))}
          </div>
          <p id={`${id}-rule`} className="mt-1.5 flex justify-between gap-3 text-xs font-medium text-slate">
            <span>At least {PASSWORD_MIN} characters. Spaces are fine.</span>
            <span className={cn("shrink-0 tabular-nums", len >= PASSWORD_MIN && "text-ink")}>{len ? `${labels[s] || "Weak"} · ${len}` : ""}</span>
          </p>
        </div>
      )}
    </div>
  );
}
