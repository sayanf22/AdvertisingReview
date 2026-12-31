"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { NonceContext } from "@/components/nonce";
import { cn } from "@/lib/cn";

/**
 * Cloudflare Turnstile widget (D13), rendered explicitly so it fits our forms and the CSP: the script is
 * added by this component with the request's nonce ('strict-dynamic' trusts it), and the widget runs in
 * Cloudflare's iframe (frame-src https://challenges.cloudflare.com).
 *
 * The token is single-use and verified on the server: bump `resetKey` after every submit to get a new
 * one. `onToken(null)` means "no valid token right now" (expired, failed or reset).
 */

export type TurnstileAction = "sign_in" | "owner_sign_in" | "forgot_password" | "signup" | "scan_check" | "page_check" | "vehicle_alert" | "page_rating";

type TurnstileApi = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<TurnstileApi> | null = null;

function loadTurnstile(nonce?: string): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    if (nonce) script.nonce = nonce;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile missing")));
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error("turnstile failed to load"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";

export function Turnstile({
  action,
  onToken,
  resetKey = 0,
  className,
}: {
  action: TurnstileAction;
  onToken: (token: string | null) => void;
  resetKey?: number;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<{ api: TurnstileApi; id: string } | null>(null);
  const callback = useRef(onToken);
  const nonce = useContext(NonceContext);
  const [failed, setFailed] = useState(!SITE_KEY);

  useEffect(() => {
    callback.current = onToken;
  });

  useEffect(() => {
    if (!SITE_KEY) return;
    let cancelled = false;
    loadTurnstile(nonce)
      .then((api) => {
        const el = box.current;
        if (cancelled || !el) return;
        const id = api.render(el, {
          sitekey: SITE_KEY,
          action,
          theme: "light",
          // "flexible" fills the form; very narrow phones get the compact widget instead of overflowing.
          size: el.offsetWidth && el.offsetWidth < 300 ? "compact" : "flexible",
          callback: (token: string) => callback.current(token),
          "expired-callback": () => callback.current(null),
          "timeout-callback": () => callback.current(null),
          "error-callback": () => {
            callback.current(null);
          },
        });
        widget.current = { api, id };
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (widget.current) widget.current.api.remove(widget.current.id);
      widget.current = null;
    };
  }, [action, nonce]);

  useEffect(() => {
    if (!resetKey || !widget.current) return;
    callback.current(null);
    widget.current.api.reset(widget.current.id);
  }, [resetKey]);

  return (
    <div className={cn("min-h-[65px]", className)} data-turnstile={action}>
      <div ref={box} />
      {failed && (
        <p className="text-sm font-semibold" role="alert">
          The robot check couldn&apos;t load. Check your connection and reload the page.
        </p>
      )}
    </div>
  );
}
