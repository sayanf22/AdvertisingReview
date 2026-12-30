import Link from "next/link";
import { Logo } from "@/components/ui/logo";
import { brand } from "@/lib/brand";
import { legalLinks } from "@/lib/legal";

const groups = [
  {
    title: "Product",
    links: [
      { href: "/#how", label: "How it works" },
      { href: "/templates", label: "Templates" },
      { href: "/#ai", label: "AI demo" },
    ],
  },
  {
    title: "Shopkeepers",
    links: [
      { href: "/login", label: "Sign in" },
      { href: "/templates", label: "Sample page" },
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
      <div className="wrap pt-16 pb-8 md:pt-20">
        <div className="grid gap-12 md:grid-cols-[1.6fr_1fr]">
          <div>
            <Logo className="[--logo-fg:#0a0a0a] [&_svg]:text-paper" />
            <p className="mt-5 max-w-xs text-[0.9375rem] leading-relaxed text-white/75">One QR. Printed once. Updated anytime.</p>
          </div>
          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3">
            {groups.map((g) => (
              <div key={g.title}>
                <p className="eyebrow text-white/60">{g.title}</p>
                <ul className="mt-4 space-y-3">
                  {g.links.map((l) => (
                    <li key={l.href}>
                      <Link href={l.href} className="text-[0.9375rem] font-medium text-white/90 transition-colors hover:text-white">
                        {l.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
        <div className="mt-16 flex flex-col items-center gap-3 border-t border-white/15 pt-6 text-center text-sm text-white/70 sm:flex-row sm:justify-between sm:text-left">
          <p>© 2026 {brand.name}</p>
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
