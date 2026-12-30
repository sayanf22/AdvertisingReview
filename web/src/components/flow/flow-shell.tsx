import { Fragment } from "react";
import Link from "next/link";
import { Logo } from "@/components/ui/logo";
import { legalLinks } from "@/lib/legal";

/** "Terms · Privacy · Pricing · Refunds · Contact" for the credit lines of the sign-in and set-up screens. */
export function LegalLinks() {
  return (
    <>
      {legalLinks().map(({ href, short }, i) => (
        <Fragment key={href}>
          {i > 0 && " · "}
          <Link href={href} className="font-semibold text-ink hover:underline">
            {short}
          </Link>
        </Fragment>
      ))}
    </>
  );
}

/** Minimal shell for scan and setup screens: logo, centred card, credit. */
export function FlowShell({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="dot-grid flex min-h-dvh flex-col bg-mist">
      <header className="wrap flex h-16 items-center justify-between md:h-20">
        <Logo />
        {aside}
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pt-4 pb-10 md:items-center md:pt-0">
        <div className="w-full max-w-md rounded-[2rem] bg-paper p-6 shadow-[0_30px_60px_-40px_rgb(0_0_0/0.4)] sm:p-9">
          {children}
        </div>
      </main>
      <p className="px-4 pb-6 text-center text-xs font-medium text-slate">
        <LegalLinks /> · Built by{" "}
        <a href="https://whycreatives.in" target="_blank" rel="noopener noreferrer" className="font-semibold text-ink hover:underline">
          WhyCreatives
        </a>
      </p>
    </div>
  );
}
