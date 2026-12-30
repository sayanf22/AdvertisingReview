import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { ButtonLink } from "@/components/ui/button";
import { Logo } from "@/components/ui/logo";
import { Reveal } from "@/components/ui/reveal";
import { TextReveal } from "@/components/ui/text-reveal";
import { brand } from "@/lib/brand";
import { legalLinks } from "@/lib/legal";
import { BackToTop } from "./back-to-top";

const groups = [
  {
    title: "Product",
    links: [
      { href: "/#how", label: "How it works" },
      { href: "/templates", label: "Templates" },
      { href: "/#ai", label: "AI demo" },
      { href: "/#features", label: "Features" },
    ],
  },
  {
    title: "Shopkeepers",
    links: [
      { href: "/login", label: "Sign in" },
      { href: "/templates", label: "Sample page" },
      { href: "/forgot-password", label: "Forgot password" },
    ],
  },
  {
    title: "Legal",
    // Terms, Privacy (and its cookie list), then the paid-service pages; Shipping only when cards are delivered.
    links: legalLinks().flatMap(({ href, label }) => (href === "/privacy" ? [{ href, label }, { href: "/privacy#cookies", label: "Cookies" }] : [{ href, label }])),
  },
];

export function SiteFooter() {
  return (
    <footer className="mt-auto rounded-t-[2rem] bg-ink text-paper md:rounded-t-[3rem]">
      <div className="wrap pt-16 pb-8 md:pt-24">
        <div className="grid gap-12 md:grid-cols-[1.2fr_2fr]">
          <Reveal>
            <Logo className="[--logo-fg:#0a0a0a] [&_svg]:text-paper" />
            <p className="mt-5 max-w-xs text-[0.9375rem] leading-relaxed text-white/80">
              QR and NFC cards that open your menu, profile or business page. Change the page whenever you like; the card stays the same.
            </p>
            <ButtonLink href="/login" variant="light" size="md" className="group mt-7">
              Sign in
              <ArrowRight className="size-4 transition-transform duration-300 group-hover:translate-x-1" />
            </ButtonLink>
          </Reveal>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-x-8 gap-y-10 sm:grid-cols-3">
            {groups.map((g) => (
              <div key={g.title}>
                <p className="eyebrow text-white/70">{g.title}</p>
                <ul className="mt-5 space-y-3.5">
                  {g.links.map((l) => (
                    <li key={l.href}>
                      <Link
                        href={l.href}
                        className="group relative inline-block text-[0.9375rem] font-medium text-white/90 transition-colors hover:text-white"
                      >
                        {l.label}
                        <span
                          aria-hidden="true"
                          className="absolute -bottom-0.5 left-0 h-px w-full origin-left scale-x-0 bg-white transition-transform duration-300 ease-out group-hover:scale-x-100"
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>

        {/* Wordmark: solid type, sized to the width so it never clips */}
        <div className="@container mt-16 md:mt-24">
          <TextReveal
            as="p"
            lines={[brand.name]}
            className="text-[16.8cqw] leading-[0.95] font-extrabold tracking-[-0.055em] text-white select-none"
          />
        </div>

        <div className="mt-10 flex flex-col items-center gap-4 border-t border-white/15 pt-6 text-center text-sm text-white/80 sm:flex-row sm:justify-between sm:text-left">
          <p>© 2026 {brand.name}</p>
          <BackToTop />
          <p>
            Built by{" "}
            <a href="https://whycreatives.in" target="_blank" rel="noopener noreferrer" className="font-semibold text-white underline-offset-4 hover:underline">
              WhyCreatives
            </a>
          </p>
        </div>
      </div>
    </footer>
  );
}
