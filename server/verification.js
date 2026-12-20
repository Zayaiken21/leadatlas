// Website detection, audit checks, and public contact phone/email extraction.
// Rules enforced:
// - A social or directory page is never classified as an official website.
// - Absence of a website is only "high" confidence when two independent methods agree.
// - Robots.txt is respected before any page is fetched.

import { settings } from "./config.js";
import { domainMatchesName } from "./matching.js";

export const SOCIAL_DOMAINS = new Set([
  "facebook.com",
  "instagram.com",
  "tiktok.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "youtube.com",
]);

export const DIRECTORY_DOMAINS = new Set([
  "yelp.com",
  "tripadvisor.com",
  "yellowpages.com",
  "google.com",
  "openstreetmap.org",
  "wikipedia.org",
  "foursquare.com",
  "mapquest.com",
]);

const THIRD_PARTY_DOMAINS = new Set([...SOCIAL_DOMAINS, ...DIRECTORY_DOMAINS]);

const TITLE_RE = /<title[^>]*>([\s\S]*?)<\/title>/i;
const VIEWPORT_RE = /<meta[^>]+name=["']viewport["']/i;
const TEL_RE = /href=["']tel:([^"'?#]+)/gi;
const MAILTO_RE = /href=["']mailto:([^"'?#]+)/gi;
const ITEMPROP_TEL_RE = /itemprop=["']telephone["'][^>]*>([^<]{7,30})</gi;
const TEXT_PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}\b/g;
const CTA_RE = /book (now|online)|request (an )?appointment|get a quote|order online|contact us/i;

function fullUrl(url) {
  const trimmed = String(url || "").trim();
  return trimmed.includes("://") ? trimmed : `https://${trimmed}`;
}

export function normalizePhoneKey(raw) {
  let digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  return digits;
}

function formatPhoneClean(raw) {
  const decoded = decodeURIComponent(String(raw || "")).replace(/^tel:/i, "").trim();
  const digits = decoded.replace(/\D/g, "");
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 11 && digits.startsWith("1")) {
    return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return decoded.replace(/\s+/g, " ");
}

function isLikelyPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return false;
  // Filter obvious non-phone repeats like 0000000000 or 1234567890 placeholders
  if (/^(\d)\1{6,}$/.test(digits)) return false;
  if (digits === "1234567890" || digits === "0123456789") return false;
  return true;
}

export function extractPhonesFromHtml(html) {
  const rawHtml = String(html || "");
  const seen = new Set();
  const found = [];

  const add = (candidate) => {
    try {
      const clean = formatPhoneClean(candidate);
      if (!isLikelyPhone(clean)) return;
      const key = normalizePhoneKey(clean);
      if (seen.has(key)) return;
      seen.add(key);
      found.push(clean);
    } catch {
      // Ignore malformed URI components
    }
  };

  for (const m of rawHtml.matchAll(TEL_RE)) add(m[1]);
  for (const m of rawHtml.matchAll(ITEMPROP_TEL_RE)) add(m[1]);

  // Strip non-visible markup before scanning visible text for phone numbers.
  const visible = rawHtml
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ");

  for (const m of visible.matchAll(TEXT_PHONE_RE)) add(m[0]);

  return found.slice(0, 8);
}

export function extractEmailsFromHtml(html) {
  const rawHtml = String(html || "");
  const seen = new Set();
  const emails = [];
  for (const m of rawHtml.matchAll(MAILTO_RE)) {
    try {
      const email = decodeURIComponent(m[1]).trim().toLowerCase();
      if (!email || !email.includes("@") || email.includes("example.com") || email.startsWith("noreply@")) {
        continue;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
      if (seen.has(email)) continue;
      seen.add(email);
      emails.push(email);
    } catch {
      // Ignore malformed mailto
    }
  }
  return emails.slice(0, 5);
}

export function hostOf(url) {
  try {
    return new URL(fullUrl(url)).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function hostIn(host, domains) {
  if (!host) return false;
  for (const d of domains) {
    if (host === d || host.endsWith(`.${d}`)) return true;
  }
  return false;
}

export function isThirdPartyUrl(url) {
  return hostIn(hostOf(url), THIRD_PARTY_DOMAINS);
}

export function parseHtml(html) {
  const text = String(html || "");
  const match = text.match(TITLE_RE);
  const phones = extractPhonesFromHtml(text);
  const emails = extractEmailsFromHtml(text);
  return {
    title: match ? match[1].trim().replace(/\s+/g, " ").slice(0, 200) : null,
    hasViewportMeta: VIEWPORT_RE.test(text),
    hasPhoneLink: /href=["']tel:/i.test(text) || phones.length > 0,
    hasEmailLink: /href=["']mailto:/i.test(text) || emails.length > 0,
    hasCta: CTA_RE.test(text),
    phones,
    emails,
  };
}

function canFetchRobots(robotsText, userAgent, targetUrl) {
  let pathname = "/";
  try {
    const parsed = new URL(targetUrl);
    pathname = parsed.pathname + parsed.search;
  } catch {
    return true;
  }

  const uaLower = userAgent.toLowerCase();
  const groups = [];
  let current = null;

  for (const rawLine of String(robotsText || "").split(/\r?\n/)) {
    const line = rawLine.split("#")[0].trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!current || current.rules.length > 0) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(val.toLowerCase());
    } else if ((key === "disallow" || key === "allow") && current) {
      current.rules.push({ allow: key === "allow", path: val });
    }
  }

  let matched = groups.filter((g) => g.agents.some((a) => a === uaLower || (a !== "*" && uaLower.includes(a))));
  if (matched.length === 0) {
    matched = groups.filter((g) => g.agents.includes("*"));
  }
  if (matched.length === 0) return true;

  let bestRule = null;
  for (const group of matched) {
    for (const rule of group.rules) {
      if (!rule.path) continue;
      if (pathname.startsWith(rule.path)) {
        if (!bestRule || rule.path.length > bestRule.path.length) {
          bestRule = rule;
        }
      }
    }
  }
  return bestRule ? bestRule.allow : true;
}

async function defaultFetch(url, timeoutMs = 6000) {
  return fetch(url, {
    redirect: "follow",
    headers: {
      "User-Agent": settings.userAgent,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function robotsAllows(base, target, fetchImpl) {
  try {
    const response =
      fetchImpl === defaultFetch
        ? await fetchImpl(`${base}/robots.txt`, 2500)
        : await fetchImpl(`${base}/robots.txt`);
    if (response.status !== 200) return true;
    const text = await response.text();
    return canFetchRobots(text, "LeadAtlas", target);
  } catch {
    return true;
  }
}

export async function checkWebsite(url, fetchImpl = defaultFetch) {
  const original = String(url || "").trim();
  const hasScheme = original.includes("://");
  const candidates = [fullUrl(original)];
  if (!hasScheme) {
    candidates.push(`http://${original}`);
  } else if (original.startsWith("https://")) {
    candidates.push(`http://${original.slice("https://".length)}`);
  }

  let lastResult = null;
  for (const target of candidates) {
    let parsed;
    try {
      parsed = new URL(target);
    } catch (err) {
      return { reachable: false, error: `Invalid URL: ${err.message}` };
    }
    const base = `${parsed.protocol}//${parsed.host}`;

    if (!(await robotsAllows(base, target, fetchImpl))) {
      return {
        reachable: false,
        blockedByRobots: true,
        error: "Disallowed by robots.txt",
      };
    }

    let response;
    try {
      response = fetchImpl === defaultFetch ? await fetchImpl(target, 6000) : await fetchImpl(target);
    } catch (err) {
      const causeMsg = err?.cause?.message || err?.cause?.code || "";
      const message = `${err?.message || err}${causeMsg ? ` (${causeMsg})` : ""}`;
      const lower = message.toLowerCase();
      const tlsError =
        lower.includes("certificate") ||
        lower.includes("ssl") ||
        lower.includes("tls") ||
        lower.includes("cert_");
      const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError" || lower.includes("aborted");
      lastResult = {
        reachable: false,
        tlsError,
        error: isTimeout ? "Site timed out (no response)" : message.slice(0, 300),
      };
      // Skip retrying plain HTTP if HTTPS already timed out or failed TLS so dead domains fail fast.
      if (!tlsError && !isTimeout && candidates.length > 1 && target.startsWith("https://")) {
        continue;
      }
      return lastResult;
    }

    const finalUrl = response.url || target;
    if (response.status >= 400) {
      lastResult = {
        reachable: false,
        statusCode: response.status,
        finalUrl,
        error: `HTTP ${response.status}`,
      };
      if (response.status >= 500 && candidates.length > 1 && target.startsWith("https://")) {
        continue;
      }
      return lastResult;
    }

    const html = await response.text();
    return {
      reachable: true,
      finalUrl,
      statusCode: response.status,
      https: finalUrl.startsWith("https://"),
      tlsError: false,
      blockedByRobots: false,
      ...parseHtml(html),
    };
  }

  return lastResult || { reachable: false, error: "Could not reach website" };
}

export function classifyWebsite(url, check, businessName) {
  if (!url) return "no_website";
  if (isThirdPartyUrl(url)) {
    return hostIn(hostOf(url), SOCIAL_DOMAINS) ? "social_only" : "directory_only";
  }
  if (!check || check.blockedByRobots) return "website_status_uncertain";
  if (!domainMatchesName(hostOf(url), businessName)) return "website_status_uncertain";
  if (check.tlsError) return "technical_error";
  if (!check.reachable) return "inaccessible";
  if (!check.https) return "needs_improvement";
  if (!check.hasViewportMeta || !(check.hasCta || check.hasPhoneLink || check.hasEmailLink)) {
    return "needs_improvement";
  }
  return "official_verified";
}

export function noWebsiteConfidence(methods) {
  const confirmed = Object.values(methods).filter((result) => result === true).length;
  if (confirmed >= 2) return "high";
  if (confirmed === 1) return "low";
  return "unverified";
}
