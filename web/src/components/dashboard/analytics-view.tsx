"use client";

import { useEffect, useState } from "react";
import { fetchAnalytics, type Analytics, type RangeDays } from "@/lib/analytics";
import { errorText } from "@/lib/api";
import { AnalyticsBody, RangePicker } from "./analytics-body";
import { DashPage, useDashboard } from "./dashboard-shell";

export { alertTotal, Change } from "./analytics-body";

const ranges: RangeDays[] = [7, 30, 90];

/** The user's own numbers from GET /api/me/analytics (counted on the server). */
export function useAnalytics(days: RangeDays) {
  const { account } = useDashboard();
  const [state, setState] = useState<{ days: RangeDays; data: Analytics | null; error: string }>({ days, data: null, error: "" });

  useEffect(() => {
    const ctl = new AbortController();
    fetchAnalytics(days, ctl.signal)
      .then((data) => setState({ days, data, error: "" }))
      .catch((error: unknown) => {
        if (!ctl.signal.aborted) setState({ days, data: null, error: errorText(error, "Couldn't load your numbers. Try again in a moment.") });
      });
    return () => ctl.abort();
  }, [days]);

  const current = state.days === days ? state : { days, data: null, error: "" };
  return { data: current.data, error: current.error, kind: account.kind };
}

export function AnalyticsView() {
  const [days, setDays] = useState<RangeDays>(30);
  const { data, error, kind } = useAnalytics(days);
  const vehicle = kind === "vehicle";

  return (
    <DashPage title="Analytics" line={vehicle ? "Scans and owner alerts." : "Views, scans and button clicks."} actions={<RangePicker ranges={ranges} days={days} onChange={setDays} />}>
      <AnalyticsBody data={data} error={error} vehicle={vehicle} />
    </DashPage>
  );
}
