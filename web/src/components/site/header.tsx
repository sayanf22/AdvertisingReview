"use client";

import { Menu, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ButtonLink } from "@/components/ui/button";
import { Logo } from "@/components/ui/logo";
import { cn } from "@/lib/cn";

const nav = [
  { href: "/#how", label: "How it works" },
  { href: "/templates", label: "Templates" },
  { href: "/#ai", label: "AI demo" },
  { href: "/#features", label: "Features" },
];

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const top = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    // "Scrolled" = the 8px strip at the top of the page has left the screen. An observer instead of a scroll
    // listener: reading scrollY in a scroll event makes the browser lay out the page right there, on every
    // event (26-41 ms per event at 6x CPU while previews were rendering, smooth-mobile traces).
    const el = top.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setScrolled(!e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <>
      <span ref={top} aria-hidden="true" className="pointer-events-none absolute top-0 left-0 h-2 w-px" />
      <header
        className={cn(
          "sticky top-0 z-50 transition-[background-color,box-shadow] duration-300",
          scrolled || open ? "bg-paper/85 shadow-[0_1px_0_var(--color-line)] backdrop-blur-xl" : "bg-transparent",
        )}
      >
        <div className="wrap flex h-16 items-center justify-between gap-4 md:h-18">
          <Logo />
          <nav className="hidden items-center gap-1 lg:flex" aria-label="Main">
            {nav.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-full px-4 py-2 text-sm font-medium text-graphite transition-colors hover:bg-mist hover:text-ink"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-2 max-lg:hidden">
            {/* No sign-up here: accounts are created only by scanning a new card. */}
            <ButtonLink href="/login" size="sm">
              Sign in
            </ButtonLink>
          </div>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            className="grid size-10 shrink-0 place-items-center rounded-full border border-line lg:hidden"
          >
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>

        <AnimatePresence>
          {open && (
            <m.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "100dvh" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              className="overflow-hidden bg-paper lg:hidden"
            >
              <nav className="wrap flex flex-col gap-1 pt-4" aria-label="Mobile">
                {nav.map((item, i) => (
                  <m.div key={item.href} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 * i + 0.1 }}>
                    <Link href={item.href} onClick={() => setOpen(false)} className="block border-b border-line py-4 text-2xl font-semibold">
                      {item.label}
                    </Link>
                  </m.div>
                ))}
                <div className="mt-6 grid gap-3">
                  <ButtonLink href="/login" size="lg" onClick={() => setOpen(false)}>
                    Sign in
                  </ButtonLink>
                </div>
              </nav>
            </m.div>
          )}
        </AnimatePresence>
      </header>
    </>
  );
}
