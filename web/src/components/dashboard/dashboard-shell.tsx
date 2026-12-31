"use client";

import { BarChart3, Home, LoaderCircle, LogOut, QrCode, SquarePen, Star, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { AiMark } from "@/components/ui/ai-mark";
import { Logo } from "@/components/ui/logo";
import { api, ApiError } from "@/lib/api";
import { signOut as endSession } from "@/lib/auth";
import { cn } from "@/lib/cn";
import type { Account, ProfileKind } from "@/lib/types";

/** `refresh` re-reads the account from the server (GET /api/me) after a change such as onboarding. */
type Ctx = { email: string; account: Account; refresh: () => Promise<void> };
const DashboardContext = createContext<Ctx | null>(null);

export function useDashboard() {
  const ctx = useContext(DashboardContext);
  if (!ctx) throw new Error("useDashboard must be used inside DashboardShell");
  return ctx;
}

type NavItem = { href: string; label: string; icon: React.ComponentType<{ className?: string }> | null };

/**
 * The AI builder lives inside the editor. Business and QR Menu pages also get Reviews (the star rating
 * block's ratings and notes).
 */
function navFor(kind?: ProfileKind): NavItem[] {
  const items: NavItem[] = [
    { href: "/dashboard", label: "Home", icon: Home },
    { href: "/dashboard/editor", label: "Editor", icon: SquarePen },
    { href: "/dashboard/analytics", label: "Analytics", icon: BarChart3 },
  ];
  if (kind === "business" || kind === "menu") items.push({ href: "/dashboard/reviews", label: "Reviews", icon: Star });
  items.push({ href: "/dashboard/qr", label: "My QR", icon: QrCode });
  return items;
}

/**
 * The signed-in user's frame. The account comes from the server (src/app/dashboard/layout.tsx checks
 * the session for every page load); every screen's data comes from /api/me/* with the same check.
 */
export function DashboardShell({ account: initial, children }: { account: Account; children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [account, setAccount] = useState(initial);

  const refresh = useCallback(async () => {
    try {
      setAccount(await api<Account>("/api/me"));
    } catch (error) {
      // The session ended (suspended, signed out elsewhere, idle): back to sign-in.
      if (error instanceof ApiError && error.status === 401) router.replace("/login");
    }
    router.refresh();
  }, [router]);

  const onboarding = path === "/dashboard/start";

  useEffect(() => {
    if (!account.kind && !onboarding) router.replace("/dashboard/start");
  }, [account.kind, onboarding, router]);

  const signOut = async () => {
    await endSession();
    router.replace("/login");
    router.refresh();
  };

  const state = { email: account.email, account };

  if (!account.kind && !onboarding) {
    return (
      <div className="grid min-h-dvh place-items-center bg-mist">
        <LoaderCircle className="size-6 animate-spin text-slate" />
      </div>
    );
  }

  const nav = navFor(account.kind);
  const isActive = (href: string) => (href === "/dashboard" ? path === "/dashboard" : path.startsWith(href));

  return (
    <DashboardContext.Provider value={{ ...state, refresh }}>
      <div className="flex min-h-dvh flex-col bg-mist">
        <header className="sticky top-0 z-40 border-b border-line bg-paper/90 backdrop-blur-xl">
          <div className="flex h-16 items-center justify-between gap-4 px-4 md:px-6">
            <Logo href="/dashboard" />
            {!onboarding && (
              <nav className="hidden items-center gap-1 lg:flex" aria-label="Dashboard">
                {nav.map((n) => (
                  <Link
                    key={n.href}
                    href={n.href}
                    className={cn(
                      "inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-sm font-semibold transition-colors xl:px-4",
                      isActive(n.href) ? "bg-ink text-paper" : "text-graphite hover:bg-mist hover:text-ink",
                    )}
                  >
                    {n.icon ? <n.icon className="size-4" /> : <AiMark />}
                    {n.label}
                  </Link>
                ))}
              </nav>
            )}
            <div className="flex items-center gap-2">
              {!onboarding && (
                <Link
                  href="/dashboard/account"
                  className={cn(
                    "flex items-center gap-2.5 rounded-full border py-1 pr-1 pl-1 transition-colors md:pl-3.5",
                    isActive("/dashboard/account") ? "border-ink" : "border-line hover:border-ink",
                  )}
                  aria-label="Account"
                >
                  <span className="hidden max-w-40 truncate text-sm font-semibold md:block">{state.account.businessName}</span>
                  <span className="grid size-8 place-items-center rounded-full bg-ink text-paper">
                    <UserRound className="size-4" />
                  </span>
                </Link>
              )}
              <button
                type="button"
                onClick={signOut}
                aria-label="Sign out"
                title="Sign out"
                className="grid size-10 place-items-center rounded-full border border-line text-graphite transition-colors hover:border-ink hover:text-ink"
              >
                <LogOut className="size-4" />
              </button>
            </div>
          </div>
        </header>

        <main className={cn("flex-1", !onboarding && "pb-24 lg:pb-0")}>{children}</main>

        {!onboarding && (
          <nav
            className="fixed inset-x-2 bottom-2 z-40 grid rounded-2xl border border-line bg-paper/95 p-1 shadow-lg backdrop-blur lg:hidden"
            style={{ gridTemplateColumns: `repeat(${nav.length}, minmax(0, 1fr))`, paddingBottom: "max(0.25rem, env(safe-area-inset-bottom))" }}
            aria-label="Dashboard mobile"
          >
            {nav.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                className={cn(
                  "flex flex-col items-center gap-1 rounded-xl py-2 text-[0.625rem] font-semibold transition-colors",
                  isActive(n.href) ? "bg-ink text-paper" : "text-graphite",
                )}
              >
                {n.icon ? <n.icon className="size-[1.05rem]" /> : <AiMark className="text-[1.05rem]" />}
                {n.label}
              </Link>
            ))}
          </nav>
        )}
      </div>
    </DashboardContext.Provider>
  );
}

export function DashPage({ title, line, children, actions }: { title: string; line?: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[84rem] px-4 py-8 sm:px-6 md:py-12 lg:px-10">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between md:mb-10">
        <div className="min-w-0">
          <h1 className="text-3xl font-extrabold tracking-[-0.03em] md:text-4xl">{title}</h1>
          {line && <p className="mt-1.5 text-[0.9375rem] text-slate">{line}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}
