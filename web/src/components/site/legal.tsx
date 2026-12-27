import Link from "next/link";
import { LEGAL, NOTICE_VERSION } from "@/lib/legal";

/**
 * Shared parts of the Terms of Use and the Privacy Notice (server components). Business facts come from
 * src/lib/legal.ts; a field that is null renders nothing at all (no label, no placeholder).
 */

/** "27 December 2026" for the notice version. */
export const noticeDate = () =>
  new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${NOTICE_VERSION}T00:00:00Z`));

export function LegalPage({ eyebrow, title, intro, children }: { eyebrow: string; title: string; intro: string; children: React.ReactNode }) {
  return (
    <div className="wrap pt-10 pb-20 md:pt-16 md:pb-28">
      <article className="mx-auto max-w-3xl min-w-0">
        <p className="eyebrow text-slate">{eyebrow}</p>
        <h1 className="mt-4 text-[2.25rem] leading-[1.05] font-extrabold tracking-[-0.03em] break-words sm:text-5xl">{title}</h1>
        <p className="mt-5 text-base text-graphite md:text-lg">{intro}</p>
        <p className="mt-3 text-sm font-semibold text-slate">Last updated {noticeDate()}</p>
        <div className="mt-10 space-y-10">{children}</div>
      </article>
    </div>
  );
}

export function LegalSection({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-title` : undefined} className="scroll-mt-24">
      <h2 id={id ? `${id}-title` : undefined} className="text-xl font-extrabold tracking-tight md:text-2xl">
        {title}
      </h2>
      <div className="mt-4 space-y-3 text-[0.9375rem] leading-relaxed break-words text-graphite [&_strong]:font-semibold [&_strong]:text-ink">{children}</div>
    </section>
  );
}

/** A bulleted list with readable spacing. */
export function Points({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="list-disc space-y-2 pl-5 marker:text-slate">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

/** Label and text pairs that stack on small screens (no table, so nothing scrolls sideways). */
export function Rows({ rows }: { rows: { label: React.ReactNode; text: React.ReactNode }[] }) {
  return (
    <dl className="divide-y divide-line rounded-2xl border border-line">
      {rows.map((r, i) => (
        <div key={i} className="grid gap-1 px-4 py-3 sm:grid-cols-[minmax(0,14rem)_1fr] sm:gap-4">
          <dt className="min-w-0 font-semibold break-words text-ink">{r.label}</dt>
          <dd className="min-w-0 break-words">{r.text}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Who runs the service, from LEGAL. Nothing when no fact is set. */
export function Operator() {
  const { entityName, entityType, postalAddress } = LEGAL;
  if (!entityName && !postalAddress) return null;
  return (
    <p>
      {entityName && (
        <>
          Designtotap is run by <strong>{entityName}</strong>
          {entityType && `, a ${entityType}`}.
        </>
      )}
      {postalAddress && <> Postal address: {postalAddress}.</>}
    </p>
  );
}

/** The grievance contact from LEGAL: only the fields that are set. True when at least one is. */
export const hasContact = () => !!(LEGAL.grievanceOfficer.name || LEGAL.grievanceOfficer.email || LEGAL.grievanceOfficer.phone);

export function Contact() {
  const g = LEGAL.grievanceOfficer;
  type Row = { label: string; text: React.ReactNode };
  const rows = ([
    g.name && { label: "Name", text: g.name },
    g.email && {
      label: "Email",
      text: (
        <a href={`mailto:${g.email}`} className="font-semibold text-ink underline underline-offset-2">
          {g.email}
        </a>
      ),
    },
    g.phone && {
      label: "Phone",
      text: (
        <a href={`tel:${g.phone.replace(/[^+\d]/g, "")}`} className="font-semibold text-ink underline underline-offset-2">
          {g.phone}
        </a>
      ),
    },
    LEGAL.postalAddress && { label: "Post", text: LEGAL.postalAddress },
  ] as (Row | null | "")[]).filter((r): r is Row => !!r);
  if (rows.length === 0) return null;
  return <Rows rows={rows} />;
}

export function TextLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="font-semibold text-ink underline underline-offset-2">
      {children}
    </Link>
  );
}
