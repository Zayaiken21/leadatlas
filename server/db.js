// In-memory data store replacing SQLite/SQLAlchemy for AI Studio runtime.
// Note: data resets when the server restarts.

import crypto from "node:crypto";

export const LEAD_STATUSES = [
  "new_discovery",
  "research_required",
  "qualified",
  "proposal_generated",
  "contacted",
  "follow_up_required",
  "interested",
  "negotiation",
  "won",
  "lost",
  "do_not_contact",
];

export function newId() {
  return crypto.randomUUID();
}

export function utcNow() {
  return new Date().toISOString();
}

const businesses = new Map();
const discoveryJobs = new Map();

export function insertBusiness(record) {
  businesses.set(record.id, record);
  return record;
}

export function getBusinessById(id) {
  return businesses.get(id) || null;
}

export function findBusinessBySource(source, sourceId) {
  for (const b of businesses.values()) {
    if (b.source === source && b.source_id === sourceId) return b;
  }
  return null;
}

export function getBusinessesByCategory(category) {
  const rows = [];
  for (const b of businesses.values()) {
    if (b.category === category) rows.push(b);
  }
  return rows;
}

export function queryBusinesses({
  country,
  category,
  activity_status,
  website_status,
  normalizedQuery,
  min_score,
  ids,
  limit = 50,
  offset = 0,
} = {}) {
  let rows = [...businesses.values()];
  if (ids instanceof Set) rows = rows.filter((b) => ids.has(b.id));
  if (country) rows = rows.filter((b) => b.country === country);
  if (category) rows = rows.filter((b) => b.category === category);
  if (activity_status) rows = rows.filter((b) => b.activity_status === activity_status);
  if (website_status) rows = rows.filter((b) => b.website_status === website_status);
  if (normalizedQuery) {
    rows = rows.filter((b) => String(b.normalized_name || "").includes(normalizedQuery));
  }
  if (min_score !== undefined && min_score !== null) {
    rows = rows.filter((b) => b.opportunity_score !== null && b.opportunity_score >= min_score);
  }
  rows.sort((a, b) => {
    const sa = a.opportunity_score ?? -Infinity;
    const sb = b.opportunity_score ?? -Infinity;
    if (sb !== sa) return sb - sa;
    return String(a.name || "").localeCompare(String(b.name || ""));
  });
  return rows.slice(offset, offset + limit);
}

export function getAllBusinessesForExport({ category, country, ids } = {}) {
  let rows = [...businesses.values()];
  if (ids instanceof Set) rows = rows.filter((b) => ids.has(b.id));
  if (category) rows = rows.filter((b) => b.category === category);
  if (country) rows = rows.filter((b) => b.country === country);
  rows.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  return rows;
}

export function saveJob(job) {
  discoveryJobs.set(job.id, job);
  return job;
}

export function getJobById(id) {
  return discoveryJobs.get(id) || null;
}

export function listJobs(limit = 20) {
  return [...discoveryJobs.values()]
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, limit);
}

export function computeStats() {
  const byActivity = {};
  const byWebsite = {};
  const countries = new Set();
  const cities = new Set();
  let highPriority = 0;
  let awaiting = 0;

  for (const b of businesses.values()) {
    byActivity[b.activity_status] = (byActivity[b.activity_status] || 0) + 1;
    byWebsite[b.website_status] = (byWebsite[b.website_status] || 0) + 1;
    if (b.country) countries.add(b.country);
    if (b.city) cities.add(`${b.country}\0${b.city}`);
    if (b.opportunity_score !== null && b.opportunity_score >= 75) highPriority++;
    if (!b.website_checked_at) awaiting++;
  }

  return {
    total_businesses: businesses.size,
    verified_active: byActivity.verified_active || 0,
    likely_active: byActivity.likely_active || 0,
    without_website: byWebsite.no_website || 0,
    broken_or_inaccessible: (byWebsite.inaccessible || 0) + (byWebsite.technical_error || 0),
    needs_redesign: byWebsite.needs_improvement || 0,
    high_priority_opportunities: highPriority,
    countries_covered: countries.size,
    cities_covered: cities.size,
    awaiting_verification: awaiting,
    by_activity_status: byActivity,
    by_website_status: byWebsite,
  };
}
