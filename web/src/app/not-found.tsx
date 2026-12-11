import { ArrowLeft } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { Logo } from "@/components/ui/logo";

export default function NotFound() {
  return (
    <div className="dot-grid flex min-h-dvh flex-col bg-mist">
      <header className="wrap flex h-16 items-center md:h-20">
        <Logo />
      </header>
      <main className="wrap flex flex-1 flex-col items-center justify-center pb-20 text-center">
        <p className="text-[7rem] leading-none font-extrabold tracking-tighter md:text-[10rem]">404</p>
        <h1 className="mt-4 text-2xl font-bold md:text-3xl">This page isn&apos;t here.</h1>
        <p className="mt-2 text-[0.9375rem] text-slate">Check the link or go back home.</p>
        <ButtonLink href="/" size="lg" className="mt-8">
          <ArrowLeft className="size-4" />
          Back home
        </ButtonLink>
      </main>
    </div>
  );
}
