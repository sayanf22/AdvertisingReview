/**
 * What is not a person opening a card (plan section 10): link-preview fetchers, crawlers, scripts and
 * our own uptime check. Their requests still get the redirect; they are just not counted.
 *
 * Matched on the User-Agent, case-insensitive. A missing User-Agent is never a phone browser.
 * Keep the patterns specific: a bare "bot" would also match phone models such as "CUBOT".
 */
const BOTS =
  /whatsapp|facebookexternalhit|facebot|meta-externalagent|telegrambot|slackbot|slack-imgproxy|twitterbot|discordbot|googlebot|google-inspectiontool|adsbot-google|mediapartners-google|bingbot|bingpreview|linkedinbot|skypeuripreview|applebot|pinterestbot|redditbot|embedly|linespider|yandex|baiduspider|duckduckbot|bytespider|petalbot|ahrefsbot|semrushbot|headlesschrome|curl\/|wget\/|python-requests|python-urllib|go-http-client|okhttp|axios\/|node-fetch|java\/|libwww-perl|^node$|^undici|designtotapuptime/i;

export function isBot(userAgent: string | null | undefined): boolean {
  const ua = (userAgent ?? "").trim();
  return ua.length === 0 || BOTS.test(ua);
}

/** Browser speculative loads (prefetch / prerender) and preview fetches are not visits. */
export function isPrefetch(headers: Headers): boolean {
  const purpose = `${headers.get("sec-purpose") ?? ""} ${headers.get("purpose") ?? ""} ${headers.get("x-purpose") ?? ""} ${headers.get("x-moz") ?? ""}`;
  return /prefetch|prerender|preview/i.test(purpose);
}
