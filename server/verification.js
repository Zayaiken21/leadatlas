// Website detection and audit checks.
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
const TEL_RE = /href=["']tel:/i;
const MAILTO_RE = /href=["']mailto:/i;
const CTA_RE = /book (now|online)|request (an )?appointment|get a quote|order online|contact us/i;

function fullUrl(url) {
  return url.includes("://") ? url : `https://${url}`;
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
  return {
    title: match ? match[1].trim().replace(/\s+/g, " ").slice(0, 200) : null,
    hasViewportMeta: VIEWPORT_RE.test(text),
    hasPhoneLink: TEL_RE.test(text),
    hasEmailLink: MAILTO_RE.test(text),
    hasCta: CTA_RE.test(text),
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

async function defaultFetch(url) {
  return fetch(url, {
    redirect: "follow",
    headers: { "User-Agent": settings.userAgent },
    signal: AbortSignal.timeout(settings.httpTimeoutSeconds * 1000),
  });
}

async function robotsAllows(base, target, fetchImpl) {
  try {
    const response = await fetchImpl(`${base}/robots.txt`);
    if (response.status !== 200) return true;
    const text = await response.text();
    return canFetchRobots(text, "LeadAtlas", target);
  } catch {
    return true;
  }
}

export async function checkWebsite(url, fetchImpl = defaultFetch) {
  const target = fullUrl(url);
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
    response = await fetchImpl(target);
  } catch (err) {
    const causeMsg = err?.cause?.message || err?.cause?.code || "";
    const message = `${err?.message || err}${causeMsg ? ` (${causeMsg})` : ""}`;
    const lower = message.toLowerCase();
    const tlsError = lower.includes("certificate") || lower.includes("ssl") || lower.includes("tls") || lower.includes("cert_");
    return {
      reachable: false,
      tlsError,
      error: message.slice(0, 300),
    };
  }

  const finalUrl = response.url || target;
  if (response.status >= 400) {
    return {
      reachable: false,
      statusCode: response.status,
      finalUrl,
      error: `HTTP ${response.status}`,
    };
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
