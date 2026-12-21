// Use-case layer shared by the API: discovery, verification, activity and scoring.

import { classifyActivity } from "./activity.js";
import { settings } from "./config.js";
import {
  findBusinessBySource,
  getAllBusinessesForExport,
  getBusinessesByCategory,
  insertBusiness,
  newId,
  saveJob,
  utcNow,
} from "./db.js";
import { isDuplicate, normalizeName } from "./matching.js";
import { measurePerformance } from "./pagespeed.js";
import { scoreOpportunity } from "./scoring.js";
import { SourceError } from "./sources/base.js";
import {
  checkWebsite,
  classifyWebsite,
  isThirdPartyUrl,
  normalizePhoneKey,
  noWebsiteConfidence,
} from "./verification.js";

export const WEBSITE_REASONS = {
  official_verified:
    "Official site reachable over HTTPS, names match, and contact or booking cues found.",
  needs_improvement:
    "Site is reachable but missing HTTPS, a mobile viewport, or a clear contact or booking call to action.",
  inaccessible: "Site returned an error or could not be reached.",
  technical_error: "Site has a TLS or certificate problem.",
  social_only:
    "Only a social media profile is linked; it is not treated as an official website.",
  directory_only:
    "Only a third-party directory listing is linked; it is not treated as an official website.",
  website_status_uncertain:
    "Ownership could not be matched or the site could not be checked (for example, robots.txt disallows it).",
};

export function rescore(b) {
  const result = scoreOpportunity({
    websiteStatus: b.website_status,
    mobileOk: b.website_mobile_ok,
    performanceScore: b.website_performance_score,
    hasOnlineBooking: b.has_online_booking,
    hasContactChannel: Boolean(b.phone || (b.phones && b.phones.length > 0) || b.email),
    activityStatus: b.activity_status,
    activityConfidence: b.activity_confidence,
    noWebsiteConfidence: b.no_website_confidence,
  });
  b.opportunity_score = result.score;
  b.score_explanations = result.explanations;
}

export function applyActivity(b, result) {
  b.activity_status = result.status;
  b.activity_confidence = result.confidence;
  b.activity_evidence_date = result.evidence_date;
  b.activity_reason = String(result.reason || "").slice(0, 500);
}

export function assessNoWebsite(b) {
  b.website_status = "no_website";
  b.website_mobile_ok = null;
  b.no_website_confidence = noWebsiteConfidence({
    source_record_has_no_website: true,
    independent_search: null,
  });
  b.website_reason =
    b.no_website_confidence === "high"
      ? "Absence confirmed by two independent methods."
      : "Source record lists no website. No independent check has confirmed this yet.";
}

function mergePhones(existing = [], foundOnWebsite = []) {
  const seen = new Set();
  const merged = [];
  // Website numbers first since they reflect the live site directly.
  for (const num of [...foundOnWebsite, ...existing]) {
    if (!num) continue;
    const key = normalizePhoneKey(num);
    if (key.length < 7 || seen.has(key)) continue;
    seen.add(key);
    merged.push(num);
  }
  return merged.slice(0, 10);
}

function buildBusiness(raw, source, areaMeta = null) {
  const now = utcNow();
  const initialPhones = Array.isArray(raw.phones) && raw.phones.length > 0
    ? raw.phones
    : raw.phone
    ? [raw.phone]
    : [];
  const b = {
    id: newId(),
    name: raw.name,
    normalized_name: normalizeName(raw.name),
    category: raw.category,
    country: raw.country || "",
    region: raw.region || "",
    city: raw.city || "",
    address: raw.address || "",
    phone: initialPhones[0] || null,
    phones: initialPhones,
    phone_sources: Array.isArray(raw.phone_sources)
      ? raw.phone_sources
      : initialPhones.length > 0
      ? ["openstreetmap"]
      : [],
    email: raw.email || null,
    website: raw.website || null,
    latitude: raw.latitude ?? null,
    longitude: raw.longitude ?? null,
    distance_miles: raw.distance_miles ?? null,
    search_area_label: areaMeta?.search_area_label || null,
    search_distance_origin: areaMeta?.search_distance_origin || null,
    has_online_booking: Boolean(raw.has_online_booking),
    source,
    source_id: raw.source_id,
    source_retrieved_at: now,
    activity_status: "activity_uncertain",
    activity_confidence: 0.0,
    activity_evidence_date: null,
    activity_reason: "",
    website_status: "unchecked",
    website_mobile_ok: null,
    website_performance_score: null,
    website_performance_error: null,
    website_checked_at: null,
    website_reason: "",
    website_title: null,
    no_website_confidence: "unverified",
    opportunity_score: null,
    score_explanations: [],
    lead_status: "new_discovery",
    notes: "",
    created_at: now,
    updated_at: now,
  };
  if (!raw.website) {
    assessNoWebsite(b);
  }
  applyActivity(b, classifyActivity({ now: new Date(), evidence: [] }));
  rescore(b);
  return b;
}

function candidateOf(b) {
  return {
    name: b.name,
    latitude: b.latitude,
    longitude: b.longitude,
    website: b.website,
    city: b.city,
  };
}

export async function runDiscovery(adapter, query) {
  adapter.validate(query);

  const job = saveJob({
    id: newId(),
    source: adapter.name,
    category: query.category,
    area_name: query.area_name,
    resolved_area_name: null,
    search_radius_miles: null,
    search_area_label: null,
    search_distance_origin: null,
    search_center_lat: null,
    search_center_lon: null,
    business_ids: [],
    status: "running",
    requested_limit: query.limit,
    fetched_count: 0,
    inserted_count: 0,
    duplicate_count: 0,
    error_message: null,
    created_at: utcNow(),
    finished_at: null,
  });

  let rawRecords = [];
  let areaMeta = null;
  try {
    if (typeof adapter.searchWithMeta === "function") {
      const result = await adapter.searchWithMeta(query);
      rawRecords = result.records || [];
      areaMeta = result.meta || null;
    } else {
      rawRecords = await adapter.search(query);
    }
  } catch (err) {
    if (err instanceof SourceError || err?.name === "SourceError") {
      console.warn(`Discovery job ${job.id} failed: ${err.message}`);
      job.status = "failed";
      job.error_message = err.message;
      job.finished_at = utcNow();
      return job;
    }
    job.status = "failed";
    job.error_message = String(err?.message || err);
    job.finished_at = utcNow();
    return job;
  }

  if (areaMeta) {
    job.resolved_area_name = areaMeta.resolved_area_name ?? null;
    job.search_radius_miles = areaMeta.search_radius_miles ?? null;
    job.search_area_label = areaMeta.search_area_label ?? null;
    job.search_distance_origin = areaMeta.search_distance_origin ?? null;
    job.search_center_lat = areaMeta.search_center_lat ?? null;
    job.search_center_lon = areaMeta.search_center_lon ?? null;
  }

  job.fetched_count = rawRecords.length;
  const existingPool =
    query.category === "all"
      ? getAllBusinessesForExport()
      : getBusinessesByCategory(query.category);
  const seen = existingPool.map((b) => ({ ...candidateOf(b), _id: b.id }));
  const runIds = new Set();

  for (const raw of rawRecords) {
    const existingBySource = findBusinessBySource(adapter.name, raw.source_id);
    if (existingBySource) {
      job.duplicate_count += 1;
      runIds.add(existingBySource.id);
      continue;
    }
    const candidate = candidateOf(raw);
    const dup = seen.find((other) => isDuplicate(candidate, other));
    if (dup) {
      job.duplicate_count += 1;
      if (dup._id) runIds.add(dup._id);
      continue;
    }
    const created = insertBusiness(buildBusiness(raw, adapter.name, areaMeta));
    seen.push({ ...candidate, _id: created.id });
    runIds.add(created.id);
    job.inserted_count += 1;
  }

  job.business_ids = [...runIds];
  job.status = job.fetched_count >= query.limit ? "partial" : "completed";
  job.error_message = null;
  job.finished_at = utcNow();
  return job;
}

export const GLOBAL_HUBS = [
  { name: "New York", region: "North America", country: "United States" },
  { name: "Toronto", region: "North America", country: "Canada" },
  { name: "Mexico City", region: "North America", country: "Mexico" },
  { name: "São Paulo", region: "South America", country: "Brazil" },
  { name: "London", region: "Europe", country: "United Kingdom" },
  { name: "Paris", region: "Europe", country: "France" },
  { name: "Berlin", region: "Europe", country: "Germany" },
  { name: "Lagos", region: "Africa", country: "Nigeria" },
  { name: "Nairobi", region: "Africa", country: "Kenya" },
  { name: "Dubai", region: "Middle East", country: "United Arab Emirates" },
  { name: "Mumbai", region: "Asia", country: "India" },
  { name: "Singapore", region: "Asia", country: "Singapore" },
  { name: "Tokyo", region: "Asia", country: "Japan" },
  { name: "Sydney", region: "Oceania", country: "Australia" },
];

export const DEFAULT_SWEEP_HUBS = [
  "New York",
  "Mexico City",
  "São Paulo",
  "London",
  "Lagos",
  "Dubai",
  "Tokyo",
  "Sydney",
];

export async function runGlobalDiscovery(
  adapter,
  { category = "all", areas = DEFAULT_SWEEP_HUBS, perAreaLimit = 20 } = {}
) {
  const uniqueAreas = [...new Set(areas.map((a) => String(a || "").trim()).filter(Boolean))].slice(0, 12);
  if (uniqueAreas.length === 0) {
    throw new Error("Provide at least one area for global discovery");
  }
  const safeCategory = String(category || "all").trim() || "all";
  adapter.validate({ category: safeCategory, area_name: uniqueAreas[0], limit: perAreaLimit });

  const job = saveJob({
    id: newId(),
    source: adapter.name,
    category: safeCategory,
    area_name: "Global sweep",
    resolved_area_name: `Global sweep (${uniqueAreas.length} hubs)`,
    search_radius_miles: null,
    search_area_label: `Global sweep (${uniqueAreas.length} hubs)`,
    search_distance_origin: null,
    search_center_lat: null,
    search_center_lon: null,
    business_ids: [],
    status: "running",
    requested_limit: uniqueAreas.length * perAreaLimit,
    fetched_count: 0,
    inserted_count: 0,
    duplicate_count: 0,
    error_message: null,
    created_at: utcNow(),
    finished_at: null,
  });

  const results = [];
  const skipped = [];
  let cursor = 0;
  const concurrency = Math.min(3, uniqueAreas.length);

  async function worker() {
    while (cursor < uniqueAreas.length) {
      const area = uniqueAreas[cursor++];
      const query = { category: safeCategory, area_name: area, limit: perAreaLimit };
      try {
        adapter.validate(query);
        if (typeof adapter.searchWithMeta === "function") {
          const res = await adapter.searchWithMeta(query);
          results.push({ area, records: res.records || [], meta: res.meta || null });
        } else {
          const records = await adapter.search(query);
          results.push({ area, records: records || [], meta: null });
        }
      } catch (err) {
        skipped.push(`${area} (${String(err?.message || err).slice(0, 80)})`);
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const existingPool =
    safeCategory === "all"
      ? getAllBusinessesForExport()
      : getBusinessesByCategory(safeCategory);
  const seen = existingPool.map((b) => ({ ...candidateOf(b), _id: b.id }));
  const runIds = new Set();
  const countries = new Set();

  for (const { area, records, meta } of results) {
    job.fetched_count += records.length;
    const hubMeta = {
      search_area_label: meta?.search_area_label || area,
      search_distance_origin: null,
    };
    for (const raw of records) {
      if (raw.country) countries.add(raw.country);
      const existingBySource = findBusinessBySource(adapter.name, raw.source_id);
      if (existingBySource) {
        job.duplicate_count += 1;
        runIds.add(existingBySource.id);
        continue;
      }
      const candidate = candidateOf(raw);
      const dup = seen.find((other) => isDuplicate(candidate, other));
      if (dup) {
        job.duplicate_count += 1;
        if (dup._id) runIds.add(dup._id);
        continue;
      }
      const cleanedRaw = { ...raw, distance_miles: null };
      const created = insertBusiness(buildBusiness(cleanedRaw, adapter.name, hubMeta));
      seen.push({ ...candidate, _id: created.id });
      runIds.add(created.id);
      job.inserted_count += 1;
    }
  }

  job.business_ids = [...runIds];
  const succeeded = results.length;
  if (countries.size > 0) {
    job.search_area_label = `Global sweep · ${countries.size} ${countries.size === 1 ? "country" : "countries"} (${succeeded}/${uniqueAreas.length} hubs)`;
    job.resolved_area_name = job.search_area_label;
  } else {
    job.search_area_label = `Global sweep (${succeeded}/${uniqueAreas.length} hubs)`;
    job.resolved_area_name = job.search_area_label;
  }

  if (succeeded === 0) {
    job.status = "failed";
    job.error_message = skipped.length > 0 ? `No hubs responded: ${skipped.join("; ")}` : "No businesses found.";
  } else if (skipped.length > 0) {
    job.status = "partial";
    job.error_message = `Skipped ${skipped.length} hub${skipped.length === 1 ? "" : "s"}: ${skipped.map((s) => s.split(" (")[0]).join(", ")}`;
  } else {
    job.status = "completed";
    job.error_message = null;
  }

  job.finished_at = utcNow();
  return job;
}

export async function verifyBusinessWebsite(b, fetchImpl, performanceFetchImpl) {
  if (!b.website) {
    assessNoWebsite(b);
    b.website_performance_score = null;
    b.website_performance_error = null;
    b.website_title = null;
  } else {
    const check = isThirdPartyUrl(b.website) ? null : await checkWebsite(b.website, fetchImpl);
    const status = classifyWebsite(b.website, check, b.name);
    b.website_status = status;
    b.website_mobile_ok = check && check.reachable ? Boolean(check.hasViewportMeta) : null;
    b.website_title = check?.title || null;

    if (check && check.reachable) {
      if (Array.isArray(check.phones) && check.phones.length > 0) {
        const merged = mergePhones(b.phones || (b.phone ? [b.phone] : []), check.phones);
        b.phones = merged;
        b.phone = merged[0] || b.phone;
        const srcSet = new Set([...(b.phone_sources || []), "website"]);
        b.phone_sources = [...srcSet];
      }
      if (!b.email && Array.isArray(check.emails) && check.emails.length > 0) {
        b.email = check.emails[0];
      }
    }

    if (
      settings.pagespeedEnabled &&
      check &&
      check.reachable &&
      status !== "social_only" &&
      status !== "directory_only"
    ) {
      const perf = await measurePerformance(
        check.finalUrl || b.website,
        "mobile",
        performanceFetchImpl
      );
      b.website_performance_score = perf.score;
      b.website_performance_error = perf.error ? perf.error.slice(0, 300) : null;
    } else {
      b.website_performance_score = null;
      b.website_performance_error = null;
    }
    let reason = WEBSITE_REASONS[status] || "";
    if (check?.error && (status === "inaccessible" || status === "technical_error")) {
      reason = `${reason} Detail: ${check.error}`;
    }
    b.website_reason = reason.slice(0, 500);
  }
  const now = utcNow();
  b.website_checked_at = now;
  b.updated_at = now;
  rescore(b);
  return b;
}

export async function verifyBatchWebsites(businesses, concurrency = 4) {
  const results = [];
  let idx = 0;
  async function worker() {
    while (idx < businesses.length) {
      const current = businesses[idx++];
      try {
        results.push(await verifyBusinessWebsite(current));
      } catch {
        results.push(current);
      }
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, businesses.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

export function applyActivityEvidence(b, evidence, permanentlyClosed, temporarilyClosed) {
  const result = classifyActivity({
    now: new Date(),
    evidence,
    permanentlyClosed,
    temporarilyClosed,
  });
  applyActivity(b, result);
  b.updated_at = utcNow();
  rescore(b);
  return b;
}
