# Designtotap – legal pages for a paid service

Written 30 December 2026. Designtotap will charge for its cards and the page service. This document lists the
sources read, what each legal page covers, and the facts the client still has to give. It is an engineering
summary, not legal advice. **A lawyer must review every legal page before launch.**

The data-protection side (DPDP Act 2023 and DPDP Rules 2025) is in [legal-dpdp.md](legal-dpdp.md). This document
adds the consumer-protection, payment and tax side.

## 1. How it works

- Every client fact lives in [`src/lib/legal.ts`](../src/lib/legal.ts) (`LEGAL`). Today every field is empty
  (`null`, or an empty list) except `pricing.mode`, which is `"quote"` (section 1.1).
- The pages render a fact only when it is set. An empty fact renders nothing (no label, no placeholder, no number),
  or only the rule the law sets whatever the facts are (for example "we acknowledge a complaint within 48 hours",
  E-Commerce Rules r. 4(5)). No price, day count or charge is ever made up.
- `/shipping` exists, and is linked from the footers, only when `LEGAL.delivery.offered` is `true`. Otherwise it
  answers 404.
- `npm run check:release` (in `web/`, [`scripts/check-release.ts`](../scripts/check-release.ts)) lists every field
  the enabled pages still need, with what it is for, and exits 1. The list depends on the facts: recurring billing
  adds the renewal fields, online payment adds the gateway, delivery adds the delivery terms. `deploy/release.sh`
  runs it for `APP_ENV=production` and stops the release while it fails, unless `ALLOW_MISSING_LEGAL=1` (only
  before go-live; RUNBOOK section 18 row 24).
- The app takes no payments. There is no payment gateway integration; the pages only describe how the client
  takes payment.
- Changing any legal text means changing `NOTICE_VERSION` in `src/lib/legal.ts` (stored with the consent at card
  sign-up). It is `2026-12-31` since the quote mode (section 1.1).

### 1.1 Pricing mode: fixed plans or a quote

`pricing.mode` says how prices are set:

- `"plans"`: fixed plans with their total prices on the Pricing page. Needs `pricing.currency`, `pricing.plans` and
  `pricing.billing` (and the billing follow-ups in section 4).
- `"quote"`: the price depends on each customer's requirements and is quoted before they order. No plan or price
  is shown, even if `pricing.plans` has entries.
- `null`: not decided. The release check asks for `pricing.mode` only, since the other price fields depend on it.

`LEGAL` is in **quote mode**. The client's answer on 31 December 2026: the cost "is not yet informed us it can be as
per the requirements and not from the app". So the price is set per customer requirement, and nobody pays in the
app.

What the pages say in quote mode (no amount, method or day count is added):

| Page | Quote-mode text |
|---|---|
| `/pricing` | Intro "How the price of a {brand.name} card and page is set, and where you pay." A *Prices* section: "The price depends on what you need. There is no fixed price list." / "Before you order, we give you a quote with what you get and the total price, with all taxes included. You order only if you agree to it." / "You don't pay in the app or on {brand.domain}." The delivery charge when set. *Tax* says "Quoted prices include GST." when registered. *Before you buy* links Contact us for "Asking for a quote, questions and complaints". |
| `/terms` | *What you buy* ends "What you get is set in the quote you agree to before you order." instead of pointing at the plans. *Price and payment* says the same as the Pricing page (quote before the order, total with taxes, no payment in the app or on the website), then the ways to pay when set. The refund rule reads "isn't what was described or agreed in your quote". |
| `/refunds` | The refund rule reads "agreed in your quote". Everything else already speaks of orders and payments, not plans. |
| `/privacy` | "invoices and payment records for the cards and services you buy" (instead of "plans"), once `payment.where` is set. |

"The total price, with all taxes included" is the rule of E-Commerce Rules r. 7(1)(e) applied to the quote, not a
client fact. "You don't pay in the app or on the website" is the client's answer, and true of the code: the app has
no payment integration.

What the release check needs in quote mode, and why:

| Field | In quote mode | Why |
|---|---|---|
| `pricing.currency` | Not needed, except when `cancellation.charge` or (with delivery) `delivery.charge` is above 0 | A quote shows no amount. A cancellation or delivery charge is still an amount on the Refunds or Shipping page and can't be written without its currency. A charge of 0 needs no currency. |
| `pricing.plans` | Not needed, and not shown | There is no price list. |
| `pricing.billing` | Not needed | One-time or recurring can be part of each quote. If the client sets it anyway, its follow-ups (`serviceTerm`, or `period`, `onNonPayment` and `cancellation.subscription`) are asked and shown as in plans mode. |
| `pricing.period`, `serviceTerm`, `onNonPayment`, `cancellation.subscription` | Not needed | They only follow from `billing`. |
| `entityName`, `entityType`, `postalAddress`, `grievanceOfficer.*`, `support.email`, `support.phone`, `governingCity` | Needed | They don't depend on the price: E-Commerce Rules r. 4(2) and r. 4(4), DPDP Rules r. 9, and the Terms' disputes clause. |
| `tax.gstRegistered` | Needed | The customer must know whether a quoted price includes GST, and the Contact page shows the GSTIN only for a registered business. |
| `payment.where` (and `shopMethods` or `gateway`) | Needed | "Not from the app" says where payment doesn't happen, not where it does: the shop, a payment link or gateway page outside the website, or both. Payment information is required by r. 7(1)(c), and the Privacy Notice's payment part depends on it. Left `null`: the answer doesn't name the shop. With a quote, `online` means a gateway's own payment page or link, never this website. |
| `payment.recordsKept` | Needed | Invoices are kept for quoted orders too (Privacy Notice retention). |
| `refunds.*`, `cancellation.rules`, `cancellation.charge` | Needed | A quoted order can still be cancelled and refunded; r. 7(1)(b) and r. 4(8) and (10) apply whatever the price. |
| `delivery.offered` (and the delivery terms when `true`) | Needed | Whether cards are delivered doesn't depend on the price. |

Code: [`src/components/site/legal-paid.tsx`](../src/components/site/legal-paid.tsx) (page bodies and the paid
sections of the Terms and the Privacy Notice), [`src/components/site/legal.tsx`](../src/components/site/legal.tsx)
(shared parts), the pages under [`src/app/(site)/`](../src/app/(site)/), the footer
([`src/components/site/footer.tsx`](../src/components/site/footer.tsx)) and the sign-in credit line
([`src/components/flow/flow-shell.tsx`](../src/components/flow/flow-shell.tsx)), both from `legalLinks()`.

## 2. Sources (read 30 December 2026)

| Document | Where | What was used |
|---|---|---|
| Consumer Protection (E-Commerce) Rules, 2020, G.S.R. 462(E), Department of Consumer Affairs, 23 July 2020 | Gazette copy: <https://static.investindia.gov.in/s3fs-public/2020-07/220661_7.pdf> (Invest India) and <http://egazette.nic.in/WriteReadData/2020/220661.pdf>. Rule text read at <https://www.consumerprotection.in/consumer-protection-e-commerce-rules-2020/> (rules 2, 4 and 7) | r. 2(1) scope: "all goods and services bought or sold over digital or electronic network"; r. 4(2) legal name, address, website, customer care and grievance officer contacts; r. 4(4) grievance officer's name, contact details and designation; r. 4(5) acknowledge within 48 hours, redress within one month; r. 4(7) National Consumer Helpline; r. 4(8) cancellation charges only if the entity bears the same when it cancels; r. 4(9) no pre-ticked consent; r. 4(10) refunds within a reasonable time, as the RBI or the law prescribes; r. 7(1) return, refund, delivery, payment information, total price in a single figure with the breakup, a ticket number per complaint; r. 7(4) no refusal to refund defective, deficient or late goods and services |
| Consumer Protection (E-Commerce) (Amendment) Rules, 2026, G.S.R. 789(E), 9 September 2026, in force 1 January 2027 | PIB release, Department of Consumer Affairs: <https://www.pib.gov.in/PressReleasePage.aspx?PRID=2308759>. Clause-by-clause comparison (secondary): <https://lexcomply.com/blog/consumer-protection-ecommerce-amendment-rules-2026-6ab1fea397f24> | Every e-commerce entity must become a partner in the National Consumer Helpline convergence process (r. 4(7), "endeavour on a best effort basis" removed); the grievance officer gives the complainant a copy of the complaint as recorded (r. 4(5)); prior price shown with any announced price reduction (r. 4(13)); yearly dark-patterns self-audit with a certificate displayed (r. 4(15)); "fax" dropped from the contact list in r. 4(2) |
| Consumer Protection Act, 2019 | Department of Consumer Affairs: <https://consumeraffairs.gov.in/pages/consumer-protection-acts>. Section text read at <https://nyayguru.com/law/consumer-protection-act/34> | s. 34(2)(d): a complaint can be filed where the complainant resides or personally works for gain |
| National Consumer Helpline | <https://consumerhelpline.gov.in> (the page is rendered by script; the numbers come from the sources on the right), <https://consumeraffairs.gov.in/pages/nch>, PIB <https://pib.gov.in/PressReleasePage.aspx?PRID=2099667>, <https://consumerhelpline.gov.in/public/convergenceprogram> | Toll-free 1915 or 1800-11-4000; WhatsApp and SMS 8800001915; the web portal; the convergence programme for companies |
| e-Jagriti (online filing with the Consumer Commissions) | PIB <https://www.pib.gov.in/PressReleaseIframePage.aspx?PRID=2269994>; portal <https://e-jagriti.gov.in> | Launched 1 January 2025; replaced e-Daakhil and three other systems |
| Razorpay, "Business Website Details" (account activation) | <https://razorpay.com/docs/payments/dashboard/account-settings/business-website-details/?preferred-country=IN>; the Malaysia version lists a Shipping policy too: <https://razorpay.com/docs/my/payments/dashboard/account-settings/business-website-details> | Pages to link: About us, Contact us, Pricing details, Terms and conditions, Privacy policy, Refunds (or Cancellation/Refund) policy; a sample invoice is uploaded |
| GST registration | CBIC FAQ <https://cbic-gst.gov.in/hindi/faq.html>; GST Council flyer <https://gstcouncil.gov.in/sites/default/files/e-version-gst-flyers/Registration_under_GST_Law_new.pdf>; CGST Act s. 22 and s. 24 <https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/acts/2017_CGST_act/active/chapter6/section24_v1.00.html> | Registration above ₹20 lakh aggregate turnover for services or mixed supplies (₹10 lakh in Manipur, Mizoram, Nagaland and Tripura); s. 24 lists cases that need registration whatever the turnover; without registration a business can't collect GST |
| CGST Act s. 36 | <https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/acts/2017_CGST_act/active/chapter8/section36_v1.00.html> | A registered person keeps accounts and records until 72 months from the due date of the annual return for that year |
| DPDP Rules, 2025, r. 1(4) | see [legal-dpdp.md](legal-dpdp.md) section 1 | Rules 3 and 5 to 16 (notice, security, breach, retention, rights) apply 18 months after 13 November 2025, that is from 13 May 2027. The notice must be understandable on its own, in plain language (r. 3) |

What could not be read:

- The Gazette PDFs of G.S.R. 462(E) and G.S.R. 789(E) could not be downloaded here (the download timed out), so
  the rule text is from the transcription above and the amendment from the PIB release and LexComply. The lawyer
  should check both against the Gazette.
- The official text of the Consumer Protection Act on India Code was not reachable (see legal-dpdp.md section 1).

## 3. What each page covers

| Page | Covers | Facts it uses (`LEGAL.…`) | Always shown (rule from the law or the product) |
|---|---|---|---|
| `/pricing` (Pricing) | Plans mode: each plan with its total price and what it includes; one-time or recurring. Quote mode: the price is quoted for the customer's requirements before the order, and isn't paid in the app or on the website (section 1.1). Both: GST; delivery charge; ways to pay; links to Refunds, Shipping, Terms, Contact | `pricing.*`, `tax.*`, `payment.where`, `payment.shopMethods`, `payment.gateway`, `delivery.charge` | "Each price is the total you pay, with all taxes included" (with the prices, r. 7(1)(e)), or with a quote "the total price, with all taxes included"; the links |
| `/refunds` (Cancellation and refunds) | How and until when an order can be cancelled and the charge; stopping a renewal; refund window, conditions, how and when refunds are paid; how to ask | `cancellation.*`, `refunds.*`, `pricing.billing` | A cancellation charge only if the business pays the same when it cancels (r. 4(8)); money back for a defective, deficient, not-as-described or late card or service (r. 7(4)); refunds within a reasonable time when no day count is set (r. 4(10)); how to ask, with the card ID |
| `/contact` (Contact us) | Legal name, type, address, GSTIN, website; customer care; grievance officer with designation; complaint handling; National Consumer Helpline, e-Jagriti, the Data Protection Board | `entityName`, `entityType`, `postalAddress`, `tax.gstin`, `support.*`, `grievanceOfficer.*` | Acknowledge in 48 hours, a copy of the complaint with a reference number, resolved within one month (r. 4(5), r. 7(1)(f)); personal-data answers within 90 days (DPDP Rules r. 14(3)); the helpline numbers and portals; the website |
| `/shipping` (Shipping and delivery), only when `delivery.offered` is `true` | Delivery areas, charge, dispatch and delivery times, courier; late or damaged cards | `delivery.*` | Money back for a late (unless force majeure) or damaged card |
| `/terms` (Terms of Use), new sections | What you buy (a printed QR and NFC card and the page service); price and payment; how long the service runs (one-time) or renewal and non-payment (recurring); cancellation and refunds; delivery; liability; disputes and law | `pricing.*`, `payment.*`, `cancellation.subscription`, `delivery.offered`, `liability`, `governingCity` | Prices include all taxes; the refund rule; "Nothing in these terms takes away the rights you have under the Consumer Protection Act, 2019"; laws of India; contact us first; the helpline and the Consumer Commission where you live or work (s. 34(2)(d)) |
| `/privacy` (Privacy Notice), new parts | "When you buy a card": invoices and payment records; the gateway handles card, UPI and net-banking details, which Designtotap never receives or stores; delivery details. The gateway and the courier as processors; retention of invoices and payment records | `payment.where`, `payment.gateway`, `payment.recordsKept`, `delivery.offered`, `delivery.carrier` | Shown only once `payment.where` is set. Retention says "As long as tax and accounting laws require" until `payment.recordsKept` is set |

The footer of the public site lists Terms of Use, Privacy Notice, Cookies, Pricing, Cancellation and refunds,
Shipping and delivery (only with delivery) and Contact us. The sign-in and set-up screens list Terms, Privacy,
Pricing, Refunds, Shipping (only with delivery) and Contact next to the WhyCreatives credit.

Tests: `tests/unit/legal.test.ts` (the release check and its output in both pricing modes, links),
`tests/unit/legal-pages.test.ts` (every page part with no facts, with every fact and fixed plans, and with a quote), `tests/api/legal.test.ts` (the built pages, `/shipping` 404),
`tests/e2e/legal.spec.ts` (footer and sign-in links, no sideways scroll at 390 px with a 20 px root font).

## 4. Client facts still needed

Fill these in `src/lib/legal.ts`, then `npm run check:release` must print "Legal details are filled in.".

Business and contacts

1. `entityName`: legal name of the business.
2. `entityType`: for example sole proprietorship or private limited company.
3. `postalAddress`: the principal address (r. 4(2)(b) asks for the headquarters and all branches).
4. `grievanceOfficer.name`, `.designation`, `.email`, `.phone`: the grievance officer (consumer complaints and
   personal data).
5. `support.email`, `support.phone`: customer care. `support.hours` is optional.
6. `governingCity`: the city whose courts hear disputes.

Price and billing

7. `pricing.mode`: `plans` or `quote`. **Set to `quote`** (section 1.1), so items 8 to 12 aren't needed unless the
   client moves to fixed plans.
8. Plans mode: `pricing.currency`, for example `INR`. Quote mode: only with a cancellation or delivery charge
   above 0.
9. Plans mode: `pricing.plans`, each plan's name, total price (all taxes included) and what it includes, one line
   each.
10. Plans mode: `pricing.billing`, `one_time` or `recurring` (optional in quote mode).
11. One-time: `pricing.serviceTerm`, one sentence on how long one payment keeps the page running.
12. Recurring: `pricing.period` (`month` or `year`), `pricing.onNonPayment` (what happens to the page and the card
    when a renewal isn't paid) and `cancellation.subscription` (how to stop the renewal).

Tax and payment

13. `tax.gstRegistered`: whether the business is registered for GST. `tax.gstin` is optional and shown when set.
14. `payment.where`: `shop`, `online` or `both`.
15. Shop: `payment.shopMethods`, for example Cash and UPI.
16. Online: `payment.gateway`, the gateway company's name (it becomes a processor in the Privacy Notice).
17. `payment.recordsKept`: how long invoices and payment records are kept (for a GST-registered business, CGST
    Act s. 36 sets at least 72 months from the due date of the annual return; ask the accountant).

Cancellation and refunds

18. `refunds.windowDays`: days after payment to ask for a refund.
19. `refunds.conditions`: when a refund is given, one line each.
20. `refunds.processingDays`: days to pay an accepted refund.
21. `refunds.method`: where a refund is paid.
22. `cancellation.rules`: how and until when an order can be cancelled.
23. `cancellation.charge`: the cancellation charge, `0` for none (r. 4(8): only if the business pays the same when
    it cancels).

Delivery

24. `delivery.offered`: whether cards are delivered or only sold in the shop.
25. With delivery: `delivery.areas`, `delivery.charge` (`0` for free), `delivery.dispatchDays`,
    `delivery.deliveryDays`. `delivery.carrier` is optional; when set it is named in the Privacy Notice.

Optional

26. `liability`: a limitation of liability written by the lawyer. Without it the Terms only say that nothing in them
    takes away the rights under the Consumer Protection Act, 2019.

## 5. Open items for the client and the lawyer

1. **Lawyer review** of `/terms`, `/privacy`, `/pricing`, `/refunds`, `/contact` and `/shipping` before launch,
   including the liability text and whether the Terms should be accepted at purchase (today "By setting up a card
   you agree to them"; a purchase in the shop happens before set-up).
2. **Which rules apply.** The E-Commerce Rules cover goods and services sold over a digital network (r. 2(1)). If
   cards are sold only in the shop, the lawyer decides which rules apply to the shop sale and which to the online
   page service; if they are sold online, the business is an inventory e-commerce entity (r. 7). The transcription
   of r. 4(1)(a) reads that an e-commerce entity must "be a company incorporated under the Companies Act"; the
   lawyer should check this against the Gazette and the business type.
3. **National Consumer Helpline convergence.** From 1 January 2027 every e-commerce entity must become a partner
   (r. 4(7) as amended). Apply through <https://consumerhelpline.gov.in/public/convergenceprogram>.
4. **Complaint process.** The Contact page states what the law requires: acknowledge within 48 hours, send a copy of
   the complaint as recorded with a reference number, resolve within one month. The client needs a way to do this
   (a mailbox and a numbered log is enough to start).
5. **Dark patterns.** A yearly self-audit against the Guidelines for Prevention and Regulation of Dark Patterns,
   2023, with the certificate displayed (r. 4(15) as amended). Not built: needs the client's audit first.
6. **Discounts.** An announced price reduction must show the prior price, the lowest price in the 30 days before
   (r. 4(13)). The config has no discount field; add one before any sale is announced.
7. **Payment details for online payment** (r. 7(1)(c)): the security of the payment methods, how to cancel regular
   payments, any fees, charge-back options and the payment provider's contact. Add them when the gateway is chosen.
   Razorpay also asks for an About us page and a sample invoice; the home page (`/home`) may serve as About us.
8. **Privacy and payments.** Whether the gateway is a Data Processor or a separate Data Fiduciary for the payer's
   data; what payment data the business receives once a gateway is used; what an invoice holds; how long delivery
   details are kept. Today the Privacy Notice names the gateway as a processor and lists what Designtotap never
   stores.
9. **GST.** Whether registration is needed (turnover, s. 24 cases, inter-State supplies), and whether to show the
   GSTIN. Ask the accountant.
10. The open data-protection items in [legal-dpdp.md](legal-dpdp.md) section 4 still apply.
11. **Quotes.** The pages promise a quote with what the customer gets and the total price, all taxes included,
    before the order. The client needs a way to give it (for example in writing, so the refund rule "isn't what was
    agreed in your quote" can be checked later), and must say where customers pay (`payment.where`): the answer
    "not from the app" rules out the app only. The lawyer should check the quote wording and whether custom orders
    change the cancellation and refund terms.
