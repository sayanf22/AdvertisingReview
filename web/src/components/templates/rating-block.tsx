"use client";

import { Star } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useContext, useId, useRef, useState } from "react";
import { Turnstile } from "@/components/ui/turnstile";
import { ApiError, errorText } from "@/lib/api";
import { cn } from "@/lib/cn";
import { sendRating } from "@/lib/reviews";
import type { Profile } from "@/lib/types";
import { EditContext, LiveContext, Section, ease } from "./parts";
import styles from "./rating.module.css";

type Stars = 1 | 2 | 3 | 4 | 5;
/**
 * pick: nothing chosen yet. high: 4-5 stars, waiting for the robot check and the answer. form: 1-3
 * stars, the note form. opening: on the way to the shop's Google review page. glad / heard: the two
 * thank-you screens (4-5 without a link, 1-3 after Submit).
 */
type Step = "pick" | "high" | "form" | "opening" | "glad" | "heard";
const STARS: Stars[] = [1, 2, 3, 4, 5];
const MESSAGE_MAX = 500;

/**
 * The star rating block, last section of the Business and QR Menu layouts. Shown when the page has it
 * switched on (`profile.reviews.enabled`), and in the editor's tap-to-edit preview while it is off (dimmed,
 * so it can be selected). Never on Personal or Gaadi Hatao pages.
 */
export function RatingSection({ profile, className }: { profile: Profile; className?: string }) {
  const { editing } = useContext(EditContext);
  if (profile.kind !== "business" && profile.kind !== "menu") return null;
  const enabled = profile.reviews?.enabled === true;
  if (!enabled && !editing) return null;
  return (
    <Section id="reviews" profile={profile} hidden={!enabled} className={className}>
      <RatingBlock profile={profile} />
    </Section>
  );
}

/**
 * On the live page (/p/{slug}) a tap on 4 or 5 stars is recorded at once (POST /api/reviews/{slug}, robot
 * check first; the widget script loads only after the first tap) and opens the Google review link from the
 * answer, or a thank-you when the shop has none. 1-3 stars open a short note form; Submit records it and
 * shows the drawn emoji. The 1-3 path never shows or links to Google. Previews send nothing.
 */
export function RatingBlock({ profile }: { profile: Profile }) {
  const { editing } = useContext(EditContext);
  const live = useContext(LiveContext) && !editing;
  const id = useId();
  const [stars, setStars] = useState<Stars | null>(null);
  const [step, setStep] = useState<Step>("pick");
  const [note, setNote] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const name = profile.name.trim() || "this shop";
  const done = step === "opening" || step === "glad" || step === "heard";

  /** A spent or refused token: the next request needs a fresh widget. */
  const freshCheck = () => {
    setToken(null);
    setAttempt((a) => a + 1);
  };

  const choose = (n: Stars) => {
    if (done || busy || editing) return;
    setStars(n);
    setError("");
    if (n >= 4) setStep(live ? "high" : "glad");
    else setStep("form");
  };

  const sendHigh = async (n: Stars, turnstileToken: string) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      const res = await sendRating(profile.slug, { stars: n, turnstileToken });
      if (res.redirect) {
        setStep("opening");
        window.location.assign(res.redirect);
      } else {
        setStep("glad");
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "turnstile_required") {
        freshCheck();
      } else {
        setError(errorText(e));
        setStep("pick");
        setStars(null);
        freshCheck();
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const submitNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stars || stars > 3 || busy || editing) return;
    setError("");
    if (!live) return setStep("heard");
    if (!token || sending.current) return;
    sending.current = true;
    setBusy(true);
    const message = note.trim();
    try {
      await sendRating(profile.slug, { stars, ...(message ? { message } : {}), turnstileToken: token });
      setStep("heard");
    } catch (err) {
      setError(errorText(err));
      freshCheck();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <div data-rating className="t-card-r border border-(--t-line) bg-(--t-card) px-4 py-5 text-center text-(--t-fg) sm:px-5">
      <h2 className="text-lg leading-snug font-bold">How was your visit?</h2>
      <p className={cn("mt-1 text-sm font-medium text-(--t-muted)", done && "invisible")}>Tap a star</p>
      {/* Five equal columns that fit any card width: stars shrink on narrow cards and large text sizes
          instead of running past the card edge; each tap target stays at least 2.75rem tall. */}
      <div className="mx-auto mt-3 grid w-full max-w-[15.5rem] grid-cols-5" role="group" aria-label="Your rating">
        {STARS.map((n) => {
          const filled = stars !== null && n <= stars;
          return (
            <m.button
              key={n}
              type="button"
              aria-label={n === 1 ? "1 star" : `${n} stars`}
              aria-pressed={stars === n}
              aria-disabled={done || busy || undefined}
              data-filled={filled ? "true" : "false"}
              onClick={() => choose(n)}
              whileTap={done ? undefined : { scale: 0.86 }}
              className="grid min-h-11 min-w-0 place-items-center rounded-full outline-offset-2 focus-visible:outline-2 focus-visible:outline-(--t-accent)"
            >
              <m.span
                className="grid w-[78%] max-w-8 place-items-center"
                animate={{ scale: filled ? [1, 1.18, 1] : 1 }}
                transition={{ duration: 0.32, ease, delay: filled ? (n - 1) * 0.04 : 0 }}
              >
                <Star
                  className={cn("aspect-square h-auto w-full transition-colors duration-200", filled ? "fill-current text-(--t-accent)" : "fill-transparent text-(--t-muted)")}
                  strokeWidth={1.75}
                  aria-hidden
                />
              </m.span>
            </m.button>
          );
        })}
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {step === "high" && (
          <m.div key="high" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.25, ease }} className="mt-4">
            <Turnstile key={attempt} action="page_rating" onToken={(t) => t && stars && stars >= 4 && void sendHigh(stars, t)} className="flex justify-center" />
            <p className="mt-2 text-sm font-semibold" role="status">
              {busy ? "Saving your rating…" : ""}
            </p>
          </m.div>
        )}

        {step === "form" && (
          <m.form
            key="form"
            onSubmit={submitNote}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.25, ease }}
            className="mt-4 text-left"
          >
            <label htmlFor={`${id}-note`} className="text-sm font-bold">
              What could have been better?
            </label>
            <textarea
              id={`${id}-note`}
              value={note}
              maxLength={MESSAGE_MAX}
              rows={3}
              placeholder="Write a few words (optional)"
              onChange={(e) => setNote(e.target.value)}
              className="t-btn-r mt-2 block w-full resize-none border border-(--t-line) bg-(--t-bg) px-3.5 py-3 text-[0.9375rem] leading-relaxed font-medium text-(--t-fg) outline-none placeholder:text-(--t-muted) focus:border-(--t-accent)"
            />
            <p className="mt-1.5 text-xs font-semibold text-(--t-muted)">Only {name} sees your note.</p>
            {live && <Turnstile key={attempt} action="page_rating" onToken={setToken} className="mt-3 flex justify-center" />}
            <button type="submit" disabled={busy || (live && !token)} className="t-btn t-btn-center t-fill mt-3 w-full disabled:opacity-60">
              {busy ? "Sending…" : "Submit"}
            </button>
          </m.form>
        )}

        {step === "opening" && (
          <m.p key="opening" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease }} className="mt-4 text-[0.9375rem] font-bold" role="status">
            Thank you! Opening Google reviews…
          </m.p>
        )}

        {step === "glad" && (
          <Thanks key="glad" emoji={<SmileEmoji />} title="Thank you!" line={`So glad you enjoyed ${name}. Your rating means a lot to them.`} />
        )}

        {step === "heard" && (
          <Thanks
            key="heard"
            emoji={<WarmEmoji />}
            title="Thank you for telling us"
            line={
              note.trim()
                ? `Your note has reached ${name}. Honest words like yours help a local business grow.`
                : `Thanks for rating ${name}. Honest feedback like yours helps a local business grow.`
            }
          />
        )}
      </AnimatePresence>

      {error && (
        <p className="mt-3 text-sm font-semibold" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function Thanks({ emoji, title, line }: { emoji: React.ReactNode; title: string; line: string }) {
  return (
    <m.div
      initial={{ opacity: 0, y: 10, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.4, ease }}
      className="mt-4"
      role="status"
    >
      {emoji}
      <p className="mt-3 text-base font-bold">{title}</p>
      <p className="mx-auto mt-1 max-w-[19rem] text-[0.9375rem] leading-relaxed text-(--t-muted)">{line}</p>
    </m.div>
  );
}

const FACE = "M40 12c16.4-.5 29.5 12.6 29.9 28.6.4 16.6-12.4 29.9-28.9 30.4C24.6 71.5 10.6 58.8 10.1 42.4 9.6 26 23 12.4 40 12Z";
const order = (i: number) => ({ "--i": i }) as React.CSSProperties;

/** Big smile with happy eyes and a sparkle (4-5 stars). */
function SmileEmoji() {
  return (
    <svg viewBox="0 0 80 80" className={styles.emoji} aria-hidden data-emoji="smile">
      <path d={FACE} className={styles.face} />
      <path d={FACE} pathLength={1} className={styles.line} style={order(0)} />
      <path d="M25.5 36c2.3-3.8 7.2-3.8 9.5 0" pathLength={1} className={styles.line} style={order(1)} />
      <path d="M45 36c2.3-3.8 7.2-3.8 9.5 0" pathLength={1} className={styles.line} style={order(1.5)} />
      <path d="M26 47c3.5 7.8 9 11.4 14.3 11.4 5.6 0 11-3.8 14.2-11.4" pathLength={1} className={styles.line} style={order(2.2)} />
      <path d="M70 6v9M65.5 10.5h9" pathLength={1} className={styles.line} style={order(3)} />
    </svg>
  );
}

/** Soft smile with rosy cheeks and a heart (1-3 stars, after Submit). */
function WarmEmoji() {
  const heart = "M66 11.2c-1.6-3-6.4-2.6-6.4 1.3 0 3.1 3.6 5.4 6.4 7.7 2.8-2.3 6.4-4.6 6.4-7.7 0-3.9-4.8-4.3-6.4-1.3Z";
  return (
    <svg viewBox="0 0 80 80" className={styles.emoji} aria-hidden data-emoji="warm">
      <path d={FACE} className={styles.face} />
      <path d={FACE} pathLength={1} className={styles.line} style={order(0)} />
      <path d="M30.5 36.5v1.2" pathLength={1} className={styles.line} style={order(1)} />
      <path d="M49.5 36.5v1.2" pathLength={1} className={styles.line} style={order(1.3)} />
      <path d="M21.5 45.5h4.5M54 45.5h4.5" pathLength={1} className={styles.line} style={order(1.8)} />
      <path d="M31 50c2.8 3.4 5.8 5 9 5s6.2-1.6 9-5" pathLength={1} className={styles.line} style={order(2.3)} />
      <path d={heart} className={styles.fill} style={order(3.4)} />
      <path d={heart} pathLength={1} className={styles.line} style={order(3)} />
    </svg>
  );
}
