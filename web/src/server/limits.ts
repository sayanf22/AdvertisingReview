/**
 * Every rate limit, lockout and lifetime number of the backend, in one place
 * (docs/qr-claim-implementation-plan.md section 9 "Rate limits", sections 3.1, 4 and 6).
 *
 * These are the client's starting values. Change them here only; nothing else in the code base
 * hard-codes a limit. Durations are in seconds unless the name says otherwise.
 */

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A counter of `points` events per `duration` seconds (rate-limiter-flexible semantics). */
export type Rule = { points: number; duration: number };

export const LIMITS = {
  /** GET /q/:id, /t/:id. The 120/min per IP is enforced by Nginx (deploy/), listed here for completeness. */
  scan: {
    nginxPerIpPerMinute: 120,
    /** The same visitor scanning the same card again within this many seconds counts once (section 10). */
    debounceSeconds: 30,
    /** Unknown QR ids per IP: after 20 in 10 min the scan screen asks for Turnstile (D19). */
    unknownIdsSoft: { points: 20, duration: 10 * MINUTE },
    /** Hard cap on unknown ids per IP: 429. */
    unknownIdsHard: { points: 60, duration: 10 * MINUTE },
  },

  /**
   * POST /api/claim/signup, sent from the card's /setup screen. Cards have no card code (FEAT-0), so
   * these limits, Turnstile and the owner's approval (after checking the person) stop sign-up abuse.
   */
  signup: {
    /** Sign-up requests per card in total; the next one puts the card On hold. */
    perCard: 3,
    /** Sign-ups that may wait for the owner at the same time on one card. */
    waitingPerCard: 1,
    perIpHour: { points: 5, duration: HOUR },
    perIpDay: { points: 20, duration: DAY },
    /** Over this the answer stays the same and nothing is recorded. */
    perEmailDay: { points: 3, duration: DAY },
    globalPerHour: { points: 100, duration: HOUR },
  },

  /** The 6-digit approval code emailed at approval. */
  approvalCode: {
    lifetimeSeconds: 7 * DAY,
    /** Wrong codes before the code dies (the user asks for a new one). */
    tries: 5,
    /** POST /api/auth/verify-approval per IP. */
    verifyPerIpHour: { points: 10, duration: HOUR },
    /** New code at most once a minute and 5 times a day per account. */
    resendEverySeconds: MINUTE,
    resendPerDay: { points: 5, duration: DAY },
  },

  /** User sign-in (POST /api/auth/sign-in/account). */
  signIn: {
    /** Wrong passwords per email (known or not) before a 15-minute lock and an email to the account. */
    perEmail: { points: 5, duration: 15 * MINUTE },
    lockSeconds: 15 * MINUTE,
    /** Failures (per IP or per email, 15 min) after which Turnstile is required. */
    turnstileAfter: 3,
    turnstileWindowSeconds: 15 * MINUTE,
    /** Wrong passwords per IP per hour, then 429. */
    perIpHour: { points: 20, duration: HOUR },
    globalWrongPerHour: { points: 500, duration: HOUR },
    /** Pending-verification session after the right password, before the approval code. */
    pendingVerificationSeconds: 15 * MINUTE,
  },

  /** Forgot / reset / change password. */
  password: {
    forgotPerEmailHour: { points: 3, duration: HOUR },
    forgotPerIpHour: { points: 10, duration: HOUR },
    /** Reset link lifetime (Better Auth resetPasswordTokenExpiresIn). */
    resetLinkSeconds: HOUR,
    /** Rejected new passwords per reset link before the link dies. */
    resetTriesPerToken: { points: 5, duration: HOUR },
    /** POST /api/auth/reset-token-valid per IP. */
    tokenCheckPerIpHour: { points: 10, duration: HOUR },
    /** Wrong current passwords on change password per account, then 429 until the window ends. */
    changeWrongPerUser: { points: 5, duration: 15 * MINUTE },
  },

  /** Console login (POST /api/auth/sign-in/email, superadmin and admin) and the password step-up. */
  ownerLogin: {
    failuresPerIp: { points: 5, duration: 15 * MINUTE },
    failuresPerAccount: { points: 10, duration: HOUR },
    lockSeconds: HOUR,
    /** Step-up password checks (POST /api/owner/step-up) per IP. */
    stepUpPerIp: { points: 5, duration: 15 * MINUTE },
    /**
     * Wrong step-up passwords per account from any network; then step-up is refused for lockSeconds and
     * the account is emailed.
     */
    stepUpPerAccount: { points: 10, duration: HOUR },
    /** A step-up password check is valid for sensitive actions for this long. */
    stepUpSeconds: 10 * MINUTE,
  },

  /**
   * Console accounts (console accounts D5-D7): invites for admins and superadmins, and the email code a
   * superadmin enters to add or promote a superadmin. The seat caps (2 admins, 2 superadmins) live in
   * the database (console_settings), not here.
   */
  console: {
    /** The set-password link in a console invite. */
    inviteLinkSeconds: DAY,
    /** A new invite link at most once a minute and 5 times a day per invited account. */
    inviteResendEverySeconds: MINUTE,
    inviteResendPerDay: { points: 5, duration: DAY },
    /** POST /api/console/invite/check and /accept together, per network. */
    invitePerIp: { points: 20, duration: HOUR },
    /** Rejected new passwords per invite link before the link dies. */
    inviteTriesPerToken: { points: 5, duration: DAY },
    /** The superadmin email code: lifetime and wrong tries before it dies. */
    otpSeconds: 10 * MINUTE,
    otpTries: 5,
    /** A new code at most once a minute and 5 times an hour per superadmin. */
    otpResendEverySeconds: MINUTE,
    otpSendPerHour: { points: 5, duration: HOUR },
    /** POST /api/owner/superadmins/confirm per network. */
    otpConfirmPerIp: { points: 10, duration: 15 * MINUTE },
  },
  /**
   * Session lifetimes (plan section 6 table): people stay signed in on their device.
   * Sensitive console actions still need a fresh password check (ownerLogin.stepUpSeconds).
   */
  sessions: {
    userAbsoluteSeconds: 30 * DAY,
    userIdleSeconds: 30 * DAY,
    ownerAbsoluteSeconds: 7 * DAY,
    ownerIdleSeconds: 7 * DAY,
    /** sessions.last_seen_at is written at most this often. */
    touchEverySeconds: MINUTE,
  },

  /**
   * POST /api/owner/batches/{id}/print-file: built on request (no secrets in it), so it can be
   * downloaded again; a 5,000-card PDF takes a few seconds of CPU, so it is capped per owner.
   */
  printFile: { perOwnerHour: { points: 30, duration: HOUR } },
  /**
   * "More cards for this shop" and adding a stock card to a shop (FEAT-001): at most maxPerAction
   * copies or new cards per action, and filesPerHour actions per owner (reprint, new cards and add
   * from stock share it).
   */
  ownerCards: { maxPerAction: 50, filesPerHour: { points: 20, duration: HOUR } },
  /**
   * POST /api/me/deletion-request (FEAT-004): a shop asks for its account and data to be deleted. The
   * request is idempotent; this caps how often a session can call it (and email the owner).
   */
  deletionRequest: { perUserDay: { points: 3, duration: DAY } },
  /** Global failure circuits: when tripped, Turnstile is forced for everyone for this long. */
  circuits: {
    forceSeconds: HOUR,
    /** At most one owner alert per circuit per this period. */
    alertEverySeconds: HOUR,
  },

  /** Logged-in user and public page endpoints (FEAT-004). */
  profileSavePerMinute: { points: 60, duration: MINUTE },
  /**
   * POST /api/me/publish per user. Every publish writes an audit row and clears the page and scan
   * caches, so it is capped well above what a person editing their page needs.
   */
  publish: { perUserMinute: { points: 10, duration: MINUTE }, perUserDay: { points: 200, duration: DAY } },
  imageUpload: { perHour: { points: 20, duration: HOUR }, totalBytes: 50 * 1024 * 1024 },
  aiBuilderPerDay: { points: 10, duration: DAY },
  gaadiHatao: {
    perQrAndIp: { points: 3, duration: 10 * MINUTE },
    perQrDay: { points: 30, duration: DAY },
    /**
     * Alert emails across all cars, per UTC calendar day (Resend's daily quota resets at 00:00 UTC).
     * Alerts go out through Resend like approval codes and reset links, and the free plan allows
     * 100 emails a day in total, so alerts may use at most half of that.
     * Over it, the alert is still counted and the visitor is told it was not sent. Raise it together
     * with the Resend plan.
     */
    emailsPerDay: { points: 50, duration: DAY },
    /** Alert emails for one car per UTC day, so one car can't use up everyone's. The owner is told once. */
    emailsPerCarDay: { points: 10, duration: DAY },
    /** An alert email still waiting after this long (Resend quota pause, retries) is dropped, not sent late. */
    emailMaxAgeSeconds: HOUR,
  },
  /**
   * Star rating block on Business and QR Menu pages (POST /api/reviews/{slug}, GET /api/me/reviews).
   * Both limits are consumed before Turnstile, so requests without a token use up their own budget.
   * /api/reviews/ has no nginx zone of its own; it falls under the general zone, like /api/alerts/.
   */
  reviews: {
    /**
     * Limiter review_page_visitor, key `${profileId}:${visitorHashHex}`. The visitor hash is IP + user
     * agent, so customers on one shop Wi-Fi with the same browser build share it: room for a table of them.
     */
    perPageAndVisitor: { points: 20, duration: 10 * MINUTE },
    /** Limiter review_ip, key = client IP. */
    perIpHour: { points: 60, duration: HOUR },
    /**
     * A later rating by the same visitor on the same page within this window gets the same answer and isn't
     * stored. Short, so it only merges double and parallel taps, not two customers sharing a visitor hash.
     */
    duplicateWindowSeconds: MINUTE,
    /** Longest feedback note (1-3 stars). */
    messageMax: 500,
    /** Ratings and notes are deleted this many days after they were made (events.purge job). */
    keepDays: 180,
    /** Feedback rows per page of GET /api/me/reviews. */
    pageSize: 20,
  },
  /**
   * Page addresses without a live page, per network, counted by /p/{slug}, /go/{slug}/{linkId} and
   * POST /api/alerts/{slug} together (src/server/scan/unknown-slugs.ts). Past the limit, until the
   * window ends, that network needs a page marker: card scans set one, /p asks shared links for a
   * robot check; without one every page address answers as unknown.
   */
  pages: { unknownSlugsPerIp: { points: 60, duration: 10 * MINUTE } },
  /**
   * POST /api/scan/verify and POST /api/pages/verify together, per network: each call costs a
   * Cloudflare Siteverify request, so a script can't send them without end.
   */
  turnstileChecksPerIp: { points: 30, duration: 10 * MINUTE },
  eventsPerIpHour: { points: 300, duration: HOUR },

  /**
   * Emails. Resend allows 10 API requests per second per team (all keys together); the worker sends
   * at most 5/s, one at a time, so other users of the team key keep headroom.
   * Quota 429s (daily_quota_exceeded, monthly_quota_exceeded) pause sending instead of spending retries:
   * the daily quota resets at 00:00 UTC; the monthly one at the billing date, which the API doesn't give,
   * so one email probes again every monthlyProbeSeconds.
   */
  email: {
    sendsPerSecond: 5,
    /** Margin after 00:00 UTC before the first email tries again. */
    dailyResetMarginSeconds: 2 * MINUTE,
    monthlyProbeSeconds: 6 * HOUR,
  },

  /** POST /api/webhooks/resend (signed by Resend through Svix). */
  resendWebhook: {
    perIpMinute: { points: 120, duration: MINUTE },
    maxBytes: 64 * 1024,
    /** Signed timestamp must be within this many seconds of the server clock (replays). */
    toleranceSeconds: 5 * MINUTE,
    /** Processed delivery ids kept for de-duplication. */
    keepEventsDays: 30,
  },

  /**
   * Better Auth's own limiter (rate_limits table): a coarse second layer per IP and path in front of
   * the limits above. Window in seconds.
   */
  betterAuth: {
    default: { window: MINUTE, max: 100 },
    rules: {
      "/sign-in/account": { window: MINUTE, max: 30 },
      "/sign-in/email": { window: MINUTE, max: 10 },
      "/passkey/*": { window: MINUTE, max: 20 },
      "/request-password-reset": { window: MINUTE, max: 10 },
      "/reset-password": { window: MINUTE, max: 10 },
      "/reset-token-valid": { window: MINUTE, max: 20 },
      "/verify-approval": { window: MINUTE, max: 20 },
      "/resend-approval": { window: MINUTE, max: 10 },
      "/change-password": { window: MINUTE, max: 10 },
    },
  },
} as const;
