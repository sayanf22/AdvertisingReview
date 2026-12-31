import { ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdminLoginForm } from "@/components/admin/login-form";
import { LegalLinks } from "@/components/flow/flow-shell";
import { WatchButton } from "@/components/guide/watch-button";
import { loginGuide } from "@/lib/guide/customer";
import { Logo } from "@/components/ui/logo";
import { Qr } from "@/components/ui/qr";
import { OWNER_BASE } from "@/lib/brand";
import { currentConsole } from "@/server/next/session";

export const metadata: Metadata = { title: "Restricted", robots: { index: false, follow: false } };

export default async function OwnerLoginPage() {
  // Already signed in to the console (checked on the server, not from the cookie's presence).
  if (await currentConsole()) redirect(OWNER_BASE);
  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <div className="flex flex-col px-5 py-6 sm:px-10 lg:px-16">
        <Logo href="/" />
        <div className="flex flex-1 items-center">
          <div className="w-full max-w-sm py-12">
            <p className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-xs font-semibold text-paper">
              <ShieldCheck className="size-3.5" /> Owner only
            </p>
            <h1 className="mt-5 text-4xl leading-[1.05] font-extrabold tracking-[-0.03em]">Owner console</h1>
            <p className="mt-2 text-[0.9375rem] text-slate">Password, then authenticator code.</p>
            <AdminLoginForm />
            <div className="mt-6">
              <WatchButton steps={loginGuide} title="How to sign in" label="How to sign in" variant="ghost" />
            </div>
          </div>
        </div>
        <p className="text-xs font-medium text-slate">
          <LegalLinks /> · Built by{" "}
          <a href="https://whycreatives.in" target="_blank" rel="noopener noreferrer" className="font-semibold text-ink hover:underline">
            WhyCreatives
          </a>
        </p>
      </div>

      <div className="relative m-3 hidden overflow-hidden rounded-[2.5rem] bg-ink lg:block">
        <div className="absolute inset-0 grid grid-cols-4 gap-6 p-10 opacity-[0.12]">
          {Array.from({ length: 16 }).map((_, i) => (
            <Qr key={i} value={`ar-pattern-${i}`} fg="#fff" className="w-full" />
          ))}
        </div>
        <div className="relative flex h-full flex-col justify-end bg-gradient-to-t from-ink via-ink/70 to-transparent p-12 text-paper xl:p-16">
          <p className="text-5xl leading-[1.05] font-extrabold tracking-[-0.03em] xl:text-6xl">
            Codes, users
            <br />
            and approvals.
          </p>
        </div>
      </div>
    </div>
  );
}
