import type { Metadata } from "next";
import { Contact, hasContact, LegalPage, LegalSection, Operator, Points, Rows, TextLink } from "@/components/site/legal";
import { paymentProcessorRows, paymentRetentionRows, PrivacyPayments } from "@/components/site/legal-paid";
import { brand } from "@/lib/brand";
import { LEGAL } from "@/lib/legal";
import { pageMetadata } from "@/lib/seo";
import { RAW_EVENT_DAYS, SALT_KEEP_DAYS } from "@/server/analytics/jobs";
import { LIMITS } from "@/server/limits";

export const metadata: Metadata = pageMetadata({
  title: "Privacy Notice",
  description: `What ${brand.name} collects when you set up a card, build a page or visit one, how long it is kept, and your rights under the DPDP Act, 2023.`,
  path: "/privacy",
});

const DAY = 24 * 60 * 60;
const days = (seconds: number) => `${Math.round(seconds / DAY)} days`;

/**
 * Privacy Notice (DPDP Act 2023 s. 5 and DPDP Rules 2025 r. 3; sources in docs/legal-dpdp.md). Every
 * statement describes what the code does today: the numbers come from src/server/limits.ts and
 * src/server/analytics/jobs.ts, the backup times from deploy/backup.sh and deploy/RUNBOOK.md step 13,
 * the cookies from src/server/auth/*, src/server/scan/* and Better Auth's own cookies. Business facts
 * (who runs the service, the grievance contact, payments, the gateway and the courier) come from
 * src/lib/legal.ts and render only when set. The app takes no payments itself.
 */
export default function PrivacyPage() {
  const contact = hasContact();
  const ask = contact ? "write to the contact under Questions and complaints below" : "ask the shop where you bought your card";

  return (
    <LegalPage
      eyebrow="Privacy"
      title="Privacy Notice"
      intro={`What ${brand.name} collects when you set up a card, build a page or visit one, why, how long it is kept, who helps us run the service, and the rights you have under the Digital Personal Data Protection Act, 2023.`}
    >
      <LegalSection title="Who we are">
        <p>
          {brand.name} ({brand.domain}) makes printed QR and NFC cards that open a shop&apos;s page. A shop sets up its card, the owner of {brand.name} approves it, and
          from then on every scan opens that shop&apos;s page. For the personal data in this notice, {brand.name} is the Data Fiduciary.
        </p>
        <Operator />
      </LegalSection>

      <LegalSection title="When you set up a card">
        <p>
          The set-up form on <strong>{brand.domain}/setup</strong> asks for:
        </p>
        <Points
          items={[
            <>
              <strong>Email address.</strong> Your sign-in name and the main ID of your account. We send the approval code and account emails to it.
            </>,
            <>
              <strong>Password.</strong> Stored only as an Argon2id hash. Nobody can read it back, including us.
            </>,
            <>
              <strong>Your name and mobile number.</strong> So the owner can check that the request is really from you, for example by calling you, before approving it.
            </>,
            <>
              <strong>Business name</strong> (optional). The name your card is saved under. For a personal page your own name is used.
            </>,
          ]}
        />
        <p>
          With the request we also record the card&apos;s ID, the time, your browser and system as your browser reports them, and a keyed hash of your network
          address (not the address itself). The owner sees the request with your name, mobile number, email, the card ID, the time and the device, and decides to approve
          or reject it. A rejected request is deleted.
        </p>
        <p>
          When it is approved, we email you a 6-digit approval code. It works for {days(LIMITS.approvalCode.lifetimeSeconds)}, only after your password, and we keep
          only a keyed hash of it. When you enter it, the card is linked to your account for good.
        </p>
      </LegalSection>

      <PrivacyPayments legal={LEGAL} />

      <LegalSection title="Your page">
        <p>
          Everything you put on your page (names, photos, links, phone numbers, address, menu) is public once you press Publish: anyone who scans your card or opens the
          page address sees it. What you save without publishing is a draft that only you see.
        </p>
        <p>
          <strong>Gaadi Hatao (vehicle) pages</strong> show your name and mobile number on the page with a Call driver button, so people can reach you about your car.
          When a visitor sends one of your preset alerts, we email it to your sign-in email. For each alert we record the time, which message was sent and a keyed hash of
          the sender&apos;s network address, to stop spam. Vehicle pages are hidden from search engines.
        </p>
        <p>
          <strong>Photos you upload</strong> are checked, re-encoded (which removes data such as the camera and location) and stored on our server under a random name.
          Uploads that your page doesn&apos;t use are deleted after 24 hours.
        </p>
        <p>
          <strong>AI pre-fill</strong> (in the editor, only when you use it and it is switched on): we send DeepSeek your page type, your business name (your own name for a
          personal page), which kinds of links you filled in (not the links themselves) and, if you give a website, its title, description and some of its text. Your
          email, mobile number and link addresses are not sent. DeepSeek returns short suggested texts that you can edit before saving.
        </p>
      </LegalSection>

      <LegalSection title="When someone scans a card or opens a page">
        <p>
          We count scans, NFC taps, page views and button taps so each shop sees how its card is used. For each one we record the card or page, how it was opened, the
          type of device (phone, tablet, computer) and the time, plus a visitor hash: a keyed hash of the network address and browser, with a key that changes every day.
          Raw network addresses are not stored. Old keys are deleted after {SALT_KEEP_DAYS} days, so a hash can&apos;t be linked to the same visitor on another day.
        </p>
        <p>
          Link previews and known bots are not counted. Raw counts are kept {RAW_EVENT_DAYS} days; daily totals are kept with the shop&apos;s account.
        </p>
        <p>
          Visitors can rate Business and QR Menu pages with stars. For a rating we store the stars, the optional note the visitor writes, the time and the same daily
          visitor hash. The shop sees the ratings and notes in its dashboard. Ratings and notes are kept {LIMITS.reviews.keepDays} days. The robot check runs when
          someone rates.
        </p>
      </LegalSection>

      <LegalSection title="Signing in and security">
        <p>
          When you sign in, we keep a session record with the time, your browser and system and your network address, so you stay signed in and can be signed out
          everywhere if needed. A shop&apos;s session lasts at most {days(LIMITS.sessions.userAbsoluteSeconds)}. Its record is deleted when you sign out, when your
          password is changed or reset, or when the account is erased.
        </p>
        <p>
          We keep a security log of account actions (sign-up, approval, sign-in, publishing, card changes) with the time and a keyed hash of the network address. It
          can&apos;t be changed or deleted by the app, and it stays after an account is erased, so misuse can still be investigated.
        </p>
        <p>
          Passwords are stored as Argon2id hashes, approval codes and reset links as hashes, the site works only over HTTPS, and backups are encrypted. If a breach of
          personal data happens, we will tell the people affected and the Data Protection Board of India as the DPDP Rules, 2025 require.
        </p>
      </LegalSection>

      <LegalSection title="Who helps us run the service">
        <p>These companies process data for us, only to run the service:</p>
        <Rows
          rows={[
            { label: "Hostinger", text: "Hosts our server (VPS): the app, the database and uploaded photos." },
            { label: "Resend", text: "Sends our emails: approval codes, password reset links, account notices and Gaadi Hatao alerts." },
            {
              label: "Cloudflare Turnstile",
              text: "The robot check on set-up, sign-in, forgot password, alert and star rating forms. It runs in a frame from Cloudflare, which sees your network address and browser to tell people from bots.",
            },
            { label: "Cloudflare R2", text: "Stores an encrypted copy of our nightly backups, away from our server." },
            { label: "DeepSeek", text: "Writes suggested page texts, only when a shop uses AI pre-fill (see Your page)." },
            ...paymentProcessorRows(LEGAL),
          ]}
        />
        <p>Some of these companies may store or process data outside India.</p>
      </LegalSection>

      <LegalSection title="How long we keep data">
        <Rows
          rows={[
            { label: "Your account and page", text: "Until you ask us to delete your account and the owner erases it." },
            { label: "A rejected or cancelled sign-up", text: "Deleted when it is rejected or cancelled." },
            { label: "Raw scan, tap, view and alert counts", text: `${RAW_EVENT_DAYS} days.` },
            { label: "Star ratings and feedback notes", text: `${LIMITS.reviews.keepDays} days.` },
            { label: "Daily totals", text: "With the shop's account." },
            { label: "Visitor-hash keys", text: `${SALT_KEEP_DAYS} days.` },
            { label: "Unused uploaded photos", text: "24 hours." },
            { label: "Emails waiting to be sent", text: "Encrypted in our queue; removed an hour after sending." },
            ...paymentRetentionRows(LEGAL),
            { label: "Security log", text: "Kept, also after an account is erased." },
            { label: "Address of an erased page", text: "Only a scrambled fingerprint of it, kept so the address never opens another shop's page." },
            {
              label: "Backups",
              text: "One encrypted backup a night. The newest 14 stay on our server; the copy in Cloudflare R2 can't be deleted for 30 days and is deleted after 90 days. Erased data can stay in backups until they expire.",
            },
          ]}
        />
      </LegalSection>

      <LegalSection title="Your rights">
        <Points
          items={[
            <>
              <strong>Access.</strong> Ask for a summary of the personal data we hold about you and who we shared it with.
            </>,
            <>
              <strong>Correction.</strong> You can change your page yourself. To correct your name, mobile number, business name or email, {ask}.
            </>,
            <>
              <strong>Erasure.</strong> On your dashboard, open Account and choose Delete my account. The owner then erases your account: your cards stop opening any page
              for good, and your page, photos, sign-up details, sign-in details and counts are deleted. We email you when it is done. If you can&apos;t sign in, for
              example because your account is switched off, {ask}.
            </>,
            <>
              <strong>Withdraw consent.</strong> Your account can&apos;t work without this data, so withdrawing consent means asking us to delete your account, as easily as
              you gave it: one button on the Account page. If you can&apos;t sign in, {ask}.
            </>,
            <>
              <strong>Nominate someone.</strong> You can name a person who may use these rights for you if you die or can&apos;t act yourself. To do so, {ask}.
            </>,
          ]}
        />
        <p>To make a request, use the email you sign in with, so we can find your account.</p>
      </LegalSection>

      <LegalSection title="Questions and complaints">
        <p>
          For questions about your data or a complaint about how we handle it, {contact ? "contact:" : "ask the shop where you bought your card."}
        </p>
        <Contact />
        <p>We reply within 90 days at the latest.</p>
        <p>
          If you aren&apos;t happy with our answer, you can complain to the <strong>Data Protection Board of India</strong>. The Act asks you to use our grievance process
          first.
        </p>
      </LegalSection>

      <LegalSection title="Children">
        <p>
          {brand.name} is for adults. You must be 18 or older to set up a card. We don&apos;t knowingly create accounts for children, and we don&apos;t track or target
          children.
        </p>
      </LegalSection>

      <LegalSection id="cookies" title="Cookies">
        <p>We use only the cookies the service needs to work. There are no advertising or tracking cookies.</p>
        <Rows
          rows={[
            {
              label: <code className="font-mono text-sm">__Secure-dtt.session_token</code>,
              text: `Keeps you signed in. ${days(LIMITS.sessions.userAbsoluteSeconds)} for shops, ${days(LIMITS.sessions.ownerAbsoluteSeconds)} for the owner.`,
            },
            {
              label: <code className="font-mono text-sm">__Host-dtt_pv</code>,
              text: `After the right password on your first sign-in, lets you enter the approval code. ${Math.round(LIMITS.signIn.pendingVerificationSeconds / 60)} minutes.`,
            },
            {
              label: <code className="font-mono text-sm">dtt_src</code>,
              text: "Set for 60 seconds when a card is scanned, so the page view isn't counted twice.",
            },
            {
              label: <code className="font-mono text-sm">dtt_uk</code>,
              text: "Set for 30 seconds when an unknown card ID is opened, so it is counted once.",
            },
            {
              label: <code className="font-mono text-sm">dtt_pg</code>,
              text: "Set for 1 hour when a card scan opens a page, so that page keeps opening on busy networks without an extra robot check.",
            },
            {
              label: <code className="font-mono text-sm">__Secure-dtt.two_factor</code>,
              text: "Owner sign-in only: between the password and the authenticator code. 10 minutes.",
            },
            {
              label: <code className="font-mono text-sm">__Secure-dtt.better-auth-passkey</code>,
              text: "Owner sign-in only: while signing in with a passkey. 5 minutes.",
            },
          ]}
        />
        <p>
          All of them are first-party and can&apos;t be read by other sites. The sign-in cookies can&apos;t be read by scripts on the page. The robot check runs in a frame
          from Cloudflare, which handles its own data as described above.
        </p>
      </LegalSection>

      <LegalSection title="Changes to this notice">
        <p>
          When this notice changes, we update the date at the top. Card set-up always shows the current version. See also the <TextLink href="/terms">Terms of Use</TextLink>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
