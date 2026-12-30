import Link from "next/link";
import { brand } from "@/lib/brand";
import { LEGAL, NOTICE_VERSION, type LegalFacts } from "@/lib/legal";

/**
 * Shared parts of the legal pages (server components). Business facts come from src/lib/legal.ts; a
 * field that is empty renders nothing at all (no label, no placeholder). Every part takes the facts as a
 * prop (the shipped LEGAL by default), so tests can render it with other facts.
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

/** Who runs the service. Nothing when no fact is set. */
export function Operator({ legal = LEGAL }: { legal?: LegalFacts }) {
  const { entityName, entityType, postalAddress } = legal;
  if (!entityName && !postalAddress) return null;
  return (
    <p>
      {entityName && (
        <>
          {brand.name} is run by <strong>{entityName}</strong>
          {entityType && `, a ${entityType}`}.
        </>
      )}
      {postalAddress && <> Postal address: {postalAddress}.</>}
    </p>
  );
}

/** The grievance officer: true when at least one way to reach them is set. */
export const hasContact = (legal: LegalFacts = LEGAL) => !!(legal.grievanceOfficer.name || legal.grievanceOfficer.email || legal.grievanceOfficer.phone);

const linkClass = "font-semibold text-ink underline underline-offset-2";

export const MailLink = ({ email }: { email: string }) => (
  <a href={`mailto:${email}`} className={linkClass}>
    {email}
  </a>
);

export const PhoneLink = ({ phone }: { phone: string }) => (
  <a href={`tel:${phone.replace(/[^+\d]/g, "")}`} className={linkClass}>
    {phone}
  </a>
);

type Row = { label: string; text: React.ReactNode };
/** Rows with an empty value dropped. */
export const presentRows = (rows: (Row | null | false | "" | undefined)[]) => rows.filter((r): r is Row => !!r);

/** The grievance officer from the facts: only the fields that are set. */
export function Contact({ legal = LEGAL }: { legal?: LegalFacts }) {
  const g = legal.grievanceOfficer;
  const rows = presentRows([
    g.name && { label: "Name", text: g.name },
    g.designation && { label: "Designation", text: g.designation },
    g.email && { label: "Email", text: <MailLink email={g.email} /> },
    g.phone && { label: "Phone", text: <PhoneLink phone={g.phone} /> },
    legal.postalAddress && { label: "Post", text: legal.postalAddress },
  ]);
  if (rows.length === 0) return null;
  return <Rows rows={rows} />;
}

export function TextLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className={linkClass}>
      {children}
    </Link>
  );
}

/** A link to another site (government pages), in a new tab. */
export function OutLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
      {children}
    </a>
  );
}
