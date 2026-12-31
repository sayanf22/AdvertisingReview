"use client";

import { Boxes, Building2, CirclePlay, KeyRound, LayoutDashboard, LogOut, QrCode, ShieldCheck, UserCog, Users } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/ui/logo";
import { signOut as endSession } from "@/lib/auth";
import { OWNER_BASE } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { listUsers } from "@/lib/owner-api";
import type { ConsoleRole } from "@/server/auth/console-roles";
import { StepUpProvider } from "./step-up";

const nav = [
  { href: OWNER_BASE, label: "Overview", icon: LayoutDashboard },
  { href: `${OWNER_BASE}/users`, label: "Users", icon: Users },
  { href: `${OWNER_BASE}/batches`, label: "Batches", icon: Boxes },
  { href: `${OWNER_BASE}/codes`, label: "Codes", icon: QrCode },
  { href: `${OWNER_BASE}/businesses`, label: "Live pages", icon: Building2 },
];

/** The guide step that explains each console page. */
const GUIDE_STEP: Record<string, string> = {
  [OWNER_BASE]: "o-overview",
  [`${OWNER_BASE}/users`]: "o-approve",
  [`${OWNER_BASE}/batches`]: "o-generate",
  [`${OWNER_BASE}/codes`]: "o-active",
  [`${OWNER_BASE}/businesses`]: "o-pages",
  [`${OWNER_BASE}/security`]: "o-security",
  [`${OWNER_BASE}/accounts`]: "o-accounts",
};
/** A shop's details page (/users/{id}) has its own step. */
const guideStep = (path: string) => GUIDE_STEP[path] ?? (path.startsWith(`${OWNER_BASE}/users/`) ? "o-user-detail" : undefined);

/** Superadmins only (console accounts D4); the page and its endpoints check again on the server. */
const ACCOUNTS = { href: `${OWNER_BASE}/accounts`, label: "Accounts", icon: UserCog };

/**
 * The console frame. Rendered only for a console session (src/app/ar-hq/(panel)/layout.tsx checks it on
 * the server and passes the email and the role); every console endpoint checks again. `role` only
 * decides what is shown: the Accounts link appears for superadmins.
 */
export function AdminShell({ email, role, children }: { email: string; role: ConsoleRole; children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [pending, setPending] = useState(0);

  // Sign-ups waiting for a decision, for the Users badge (refreshed on every console page).
  useEffect(() => {
    let live = true;
    listUsers({ status: "pending", limit: 1 })
      .then((r) => live && setPending(r.counts.pending))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [path]);

  const isActive = (href: string) => (href === OWNER_BASE ? path === OWNER_BASE : path.startsWith(href));

  const signOut = async () => {
    await endSession();
    router.replace(`${OWNER_BASE}/login`);
    router.refresh();
  };

  const Badge = ({ on }: { on: boolean }) =>
    pending > 0 ? (
      <span
        className={cn(
          "ml-auto grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[0.6875rem] font-bold tabular-nums",
          on ? "bg-paper text-ink" : "bg-ink text-paper",
        )}
      >
        {pending}
      </span>
    ) : null;

  const securityOn = isActive(`${OWNER_BASE}/security`);
  const accountsOn = isActive(ACCOUNTS.href);
  const sideNav = role === "superadmin" ? [...nav, ACCOUNTS] : nav;
  const helpOn = isActive(`${OWNER_BASE}/help`);

  return (
    <StepUpProvider>
      <div className="flex min-h-dvh bg-mist">
        <aside className="no-print sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-line bg-paper p-5 lg:flex xl:w-72">
          <Logo href={OWNER_BASE} className="px-2" />
          <p className="mt-3 inline-flex items-center gap-1.5 self-start rounded-full bg-ink px-2.5 py-1 text-[0.6875rem] font-semibold text-paper">
            <ShieldCheck className="size-3.5" /> Owner console
          </p>
          <nav className="mt-8 space-y-1" aria-label="Owner">
            {sideNav.map((n) => {
              const on = isActive(n.href);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  className={cn(
                    "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors",
                    on ? "bg-ink text-paper" : "text-graphite hover:bg-mist hover:text-ink",
                  )}
                >
                  <n.icon className="size-[1.1rem]" />
                  {n.label}
                  {n.label === "Users" && <Badge on={on} />}
                </Link>
              );
            })}
          </nav>
          <Link
            href={`${OWNER_BASE}/help`}
            className={cn("mt-4 flex items-center gap-3 rounded-xl border px-3 py-2.5 text-sm font-semibold", helpOn ? "border-ink bg-ink text-paper" : "border-line hover:border-ink")}
          >
            <CirclePlay className="size-[1.1rem]" /> How to use
          </Link>
          <div className="mt-auto flex items-center gap-3 rounded-2xl border border-line p-3">
            <span className="grid size-9 place-items-center rounded-full bg-ink text-xs font-bold text-paper">OW</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{role === "superadmin" ? "Superadmin" : "Admin"}</span>
              <span className="block truncate text-xs text-slate">{email}</span>
            </span>
            <Link
              href={`${OWNER_BASE}/security`}
              aria-label="Security"
              title="Security"
              className={cn("grid size-9 place-items-center rounded-full", securityOn ? "bg-ink text-paper" : "text-graphite hover:bg-mist hover:text-ink")}
            >
              <KeyRound className="size-4" />
            </Link>
            <button
              type="button"
              onClick={signOut}
              aria-label="Sign out"
              title="Sign out"
              className="grid size-9 place-items-center rounded-full text-graphite hover:bg-mist hover:text-ink"
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-paper/90 px-4 backdrop-blur lg:hidden">
            <Logo href={OWNER_BASE} />
            <div className="flex items-center gap-2">
              {role === "superadmin" && (
                <Link
                  href={ACCOUNTS.href}
                  aria-label="Accounts"
                  className={cn("grid size-10 shrink-0 place-items-center rounded-full border", accountsOn ? "border-ink bg-ink text-paper" : "border-line")}
                >
                  <UserCog className="size-4" />
                </Link>
              )}
              <Link
                href={`${OWNER_BASE}/help`}
                aria-label="How to use"
                className={cn("grid size-10 shrink-0 place-items-center rounded-full border", helpOn ? "border-ink bg-ink text-paper" : "border-line")}
              >
                <CirclePlay className="size-4" />
              </Link>
              <Link
                href={`${OWNER_BASE}/security`}
                aria-label="Security"
                className={cn("grid size-10 shrink-0 place-items-center rounded-full border", securityOn ? "border-ink bg-ink text-paper" : "border-line")}
              >
                <KeyRound className="size-4" />
              </Link>
              <button type="button" onClick={signOut} aria-label="Sign out" className="grid size-10 shrink-0 place-items-center rounded-full border border-line">
                <LogOut className="size-4" />
              </button>
            </div>
          </header>
          <main className="flex-1 px-4 py-6 pb-28 sm:px-6 md:py-10 lg:px-10 lg:pb-12 xl:px-14">{children}</main>
        </div>

        <nav
          className="no-print fixed inset-x-2 bottom-2 z-40 grid grid-cols-5 rounded-2xl border border-line bg-paper/95 p-1 shadow-lg backdrop-blur lg:hidden"
          aria-label="Owner mobile"
        >
          {nav.map((n) => {
            const on = isActive(n.href);
            return (
              <Link
                key={n.href}
                href={n.href}
                className={cn(
                  "relative flex flex-col items-center gap-1 rounded-xl py-2 text-[0.625rem] font-semibold transition-colors",
                  on ? "bg-ink text-paper" : "text-graphite",
                )}
              >
                <n.icon className="size-[1.05rem]" />
                {n.label}
                {n.label === "Users" && pending > 0 && (
                  <span className="absolute top-1 right-[22%] size-2 rounded-full bg-ink ring-2 ring-paper" />
                )}
              </Link>
            );
          })}
        </nav>
      </div>
    </StepUpProvider>
  );
}

export function PageHead({
  title,
  line,
  children,
}: {
  title: string;
  line?: string;
  children?: React.ReactNode;
}) {
  const guide = guideStep(usePathname());
  return (
    <div className="no-print mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between md:mb-10">
      <div>
        <h1 className="text-3xl font-extrabold tracking-[-0.03em] md:text-4xl">{title}</h1>
        {line && <p className="mt-1.5 text-[0.9375rem] text-slate">{line}</p>}
        {guide && (
          <Link href={`${OWNER_BASE}/help?v=dashboard&at=${guide}`} className="mt-2 inline-flex items-center gap-1.5 text-sm font-bold underline underline-offset-4">
            <CirclePlay className="size-4" /> Watch how this works
          </Link>
        )}
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}
