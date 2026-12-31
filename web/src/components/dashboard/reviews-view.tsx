"use client";

import { LoaderCircle, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { errorText } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fetchReviews, type Feedback, type ReviewSummary } from "@/lib/reviews";
import { DashPage, useDashboard } from "./dashboard-shell";

const day = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const LOAD_ERROR = "Couldn't load your ratings. Try again in a moment.";

type State = { summary: ReviewSummary | null; feedback: Feedback[]; next: number | null; error: string; loading: boolean };

/**
 * The shop's star ratings from GET /api/me/reviews (counted on the server, last 180 days): the summary,
 * then the 1-3 star notes newest first, 20 at a time. Business and QR Menu pages only.
 */
export function ReviewsView() {
  const { account } = useDashboard();
  const rated = account.kind === "business" || account.kind === "menu";
  const [state, setState] = useState<State>({ summary: null, feedback: [], next: null, error: "", loading: rated });
  const [more, setMore] = useState({ busy: false, error: "" });

  useEffect(() => {
    if (!rated) return;
    const ctl = new AbortController();
    fetchReviews(undefined, ctl.signal)
      .then((page) => setState({ summary: page.summary ?? null, feedback: page.feedback, next: page.next, error: "", loading: false }))
      .catch((error: unknown) => {
        if (!ctl.signal.aborted) setState((s) => ({ ...s, error: errorText(error, LOAD_ERROR), loading: false }));
      });
    return () => ctl.abort();
  }, [rated]);

  const loadMore = async () => {
    if (state.next === null || more.busy) return;
    setMore({ busy: true, error: "" });
    try {
      const page = await fetchReviews(state.next);
      setState((s) => ({ ...s, feedback: [...s.feedback, ...page.feedback], next: page.next }));
      setMore({ busy: false, error: "" });
    } catch (error) {
      setMore({ busy: false, error: errorText(error, LOAD_ERROR) });
    }
  };

  return (
    <DashPage title="Reviews" line="Star ratings and feedback from your page. Last 180 days.">
      {!rated ? (
        <p className="rounded-[1.75rem] bg-paper p-6 text-sm font-semibold">Star rating is for Business and QR Menu pages.</p>
      ) : state.loading ? (
        <div className="grid gap-4 lg:grid-cols-[22rem_1fr]" aria-busy="true">
          <span className="h-72 animate-pulse rounded-[1.75rem] bg-paper" />
          <span className="h-72 animate-pulse rounded-[1.75rem] bg-paper" />
        </div>
      ) : state.error ? (
        <p className="rounded-[1.75rem] bg-paper p-6 text-sm font-semibold" role="alert">
          {state.error}
        </p>
      ) : !state.summary || state.summary.total === 0 ? (
        <div className="rounded-[1.75rem] bg-paper p-6 md:p-8">
          <p className="text-[0.9375rem] font-semibold">No ratings yet. Turn on Star rating in the editor and publish.</p>
          <ButtonLink href="/dashboard/editor" variant="secondary" size="sm" className="mt-4">
            Open the editor
          </ButtonLink>
        </div>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[22rem_1fr]">
          <Summary summary={state.summary} />
          <section className="rounded-[1.75rem] bg-paper p-5 md:p-6" aria-labelledby="feedback-title">
            <h2 id="feedback-title" className="text-lg font-bold">
              Notes from 1 to 3 star ratings
            </h2>
            <p className="mt-1 text-sm text-slate">Only you see these. Newest first.</p>
            {state.feedback.length === 0 ? (
              <p className="mt-5 text-sm font-semibold text-graphite">No 1 to 3 star ratings yet.</p>
            ) : (
              <ul className="mt-5 divide-y divide-line">
                {state.feedback.map((f) => (
                  <li key={f.id} className="py-4 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-3">
                      <Stars value={f.stars} />
                      <time dateTime={f.createdAt} className="shrink-0 text-xs font-semibold text-slate">
                        {day.format(new Date(f.createdAt))}
                      </time>
                    </div>
                    <p className={cn("mt-2 text-[0.9375rem] leading-relaxed break-words whitespace-pre-wrap", !f.message && "text-slate")}>{f.message ?? "No message"}</p>
                  </li>
                ))}
              </ul>
            )}
            {state.next !== null && (
              <Button variant="secondary" size="sm" className="mt-5 w-full" disabled={more.busy} onClick={() => void loadMore()}>
                {more.busy && <LoaderCircle className="size-4 animate-spin" />} Show more
              </Button>
            )}
            {more.error && (
              <p className="mt-3 text-sm font-semibold" role="alert">
                {more.error}
              </p>
            )}
          </section>
        </div>
      )}
    </DashPage>
  );
}

function Summary({ summary }: { summary: ReviewSummary }) {
  const average = summary.average ?? 0;
  const top = Math.max(1, ...([1, 2, 3, 4, 5] as const).map((n) => summary.counts[n]));
  return (
    <section className="rounded-[1.75rem] bg-paper p-5 md:p-6" aria-label="Rating summary">
      <div className="flex items-end gap-3">
        <span className="text-5xl font-extrabold tracking-[-0.03em] tabular-nums" data-average>
          {average.toFixed(1)}
        </span>
        <div className="pb-1.5">
          <Stars value={Math.round(average)} />
          <p className="mt-1 text-sm font-semibold text-graphite" data-total>
            {summary.total === 1 ? "1 rating" : `${summary.total} ratings`}
          </p>
        </div>
      </div>
      <ul className="mt-6 space-y-2.5">
        {([5, 4, 3, 2, 1] as const).map((n) => {
          const count = summary.counts[n];
          return (
            <li key={n} className="flex items-center gap-3 text-sm font-semibold">
              <span className="inline-flex w-8 shrink-0 items-center gap-1 tabular-nums">
                {n} <Star className="size-3.5 fill-current" aria-hidden />
              </span>
              <span className="h-2 flex-1 overflow-hidden rounded-full bg-mist">
                <span className="block h-full rounded-full bg-ink" style={{ width: `${(count / top) * 100}%` }} />
              </span>
              <span className="w-8 shrink-0 text-right text-graphite tabular-nums">{count}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Stars({ value }: { value: number }) {
  return (
    <span className="inline-flex gap-0.5" role="img" aria-label={value === 1 ? "1 star" : `${value} stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={cn("size-4", n <= value ? "fill-current text-ink" : "text-steel")} aria-hidden />
      ))}
    </span>
  );
}
