import express from "express";
import { EVIDENCE_KINDS } from "./activity.js";
import {
  computeStats,
  getAllBusinessesForExport,
  getBusinessById,
  getJobById,
  LEAD_STATUSES,
  listJobs,
  queryBusinesses,
  utcNow,
} from "./db.js";
import { exportBusinesses } from "./exports.js";
import { normalizeName } from "./matching.js";
import {
  applyActivityEvidence,
  DEFAULT_SWEEP_HUBS,
  GLOBAL_HUBS,
  runDiscovery,
  runGlobalDiscovery,
  verifyBatchWebsites,
  verifyBusinessWebsite,
} from "./services.js";
import { REGISTRY } from "./sources/base.js";
import { suggestAreas } from "./sources/overpass.js";

const router = express.Router();

function requireBusiness(id, res) {
  const business = getBusinessById(id);
  if (!business) {
    res.status(404).json({ detail: "Business not found" });
    return null;
  }
  return business;
}

router.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

router.get("/categories", (_req, res) => {
  const out = {};
  for (const [name, adapter] of REGISTRY.entries()) {
    out[name] = [...adapter.categories].sort();
  }
  res.json(out);
});

router.get("/discovery/hubs", (_req, res) => {
  res.json({
    hubs: GLOBAL_HUBS,
    default_sweep: DEFAULT_SWEEP_HUBS,
  });
});

router.get("/discovery/suggest", async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 80);
  if (q.length < 2) return res.json({ suggestions: [] });
  try {
    const suggestions = await suggestAreas(q);
    res.json({ suggestions });
  } catch {
    res.json({ suggestions: [] });
  }
});

router.post("/discovery/global", async (req, res) => {
  const body = req.body || {};
  const source = body.source || "openstreetmap_overpass";
  const category = String(body.category || "all").trim() || "all";
  const perAreaLimit = body.per_area_limit === undefined ? 20 : Number(body.per_area_limit);
  const rawAreas = Array.isArray(body.areas) ? body.areas : DEFAULT_SWEEP_HUBS;

  if (category.length > 80) {
    return res.status(422).json({ detail: "category must be at most 80 characters" });
  }
  if (!Number.isInteger(perAreaLimit) || perAreaLimit < 5 || perAreaLimit > 100) {
    return res.status(422).json({ detail: "per_area_limit must be an integer between 5 and 100" });
  }
  const areas = rawAreas
    .map((a) => String(a || "").trim())
    .filter((a) => a.length >= 2 && a.length <= 120)
    .slice(0, 12);
  if (areas.length === 0) {
    return res.status(422).json({ detail: "areas must contain at least 1 valid location" });
  }

  const adapter = REGISTRY.get(source);
  if (!adapter) {
    return res.status(404).json({ detail: "Unknown source" });
  }

  try {
    const job = await runGlobalDiscovery(adapter, {
      category,
      areas,
      perAreaLimit,
    });
    return res.status(201).json(job);
  } catch (err) {
    return res.status(400).json({ detail: err.message || String(err) });
  }
});

router.post("/discovery/jobs", async (req, res) => {
  const body = req.body || {};
  const source = body.source || "openstreetmap_overpass";
  const category = String(body.category || "").trim();
  const area_name = String(body.area_name || "").trim();
  const limit = body.limit === undefined ? 100 : Number(body.limit);

  if (!category || category.length > 80) {
    return res.status(422).json({ detail: "category must be between 1 and 80 characters" });
  }
  if (area_name.length < 2 || area_name.length > 120) {
    return res.status(422).json({ detail: "area_name must be between 2 and 120 characters" });
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
    return res.status(422).json({ detail: "limit must be an integer between 1 and 1000" });
  }

  const adapter = REGISTRY.get(source);
  if (!adapter) {
    return res.status(404).json({ detail: "Unknown source" });
  }

  try {
    const job = await runDiscovery(adapter, { category, area_name, limit });
    return res.status(201).json(job);
  } catch (err) {
    return res.status(400).json({ detail: err.message || String(err) });
  }
});

router.get("/discovery/jobs", (req, res) => {
  const rawLimit = req.query.limit === undefined ? 20 : Number(req.query.limit);
  const limit = Number.isInteger(rawLimit) ? Math.max(1, Math.min(100, rawLimit)) : 20;
  res.json(listJobs(limit));
});

router.get("/businesses", (req, res) => {
  const country = req.query.country ? String(req.query.country) : undefined;
  const category = req.query.category ? String(req.query.category) : undefined;
  const activity_status = req.query.activity_status ? String(req.query.activity_status) : undefined;
  const website_status = req.query.website_status ? String(req.query.website_status) : undefined;
  const q = req.query.q ? String(req.query.q).slice(0, 120) : undefined;
  const minScoreRaw = req.query.min_score;
  const min_score =
    minScoreRaw !== undefined && minScoreRaw !== ""
      ? Math.max(0, Math.min(100, Number(minScoreRaw)))
      : undefined;
  const rawLimit = req.query.limit === undefined ? 50 : Number(req.query.limit);
  const limit = Number.isInteger(rawLimit) ? Math.max(1, Math.min(1000, rawLimit)) : 50;
  const rawOffset = req.query.offset === undefined ? 0 : Number(req.query.offset);
  const offset = Number.isInteger(rawOffset) ? Math.max(0, rawOffset) : 0;

  const jobId = req.query.job_id ? String(req.query.job_id) : undefined;
  let ids;
  if (jobId) {
    const job = getJobById(jobId);
    ids = new Set(job?.business_ids || []);
  }

  const items = queryBusinesses({
    country,
    category,
    activity_status,
    website_status,
    normalizedQuery: q ? normalizeName(q) : undefined,
    min_score: Number.isFinite(min_score) ? min_score : undefined,
    ids,
    limit,
    offset,
  });

  res.json({ items, limit, offset });
});

router.get("/businesses/:id", (req, res) => {
  const business = requireBusiness(req.params.id, res);
  if (!business) return;
  res.json(business);
});

router.patch("/businesses/:id", (req, res) => {
  const business = requireBusiness(req.params.id, res);
  if (!business) return;

  const { lead_status, notes } = req.body || {};
  if (lead_status !== undefined && lead_status !== null) {
    if (!LEAD_STATUSES.includes(lead_status)) {
      return res.status(422).json({ detail: "Unknown lead status" });
    }
    business.lead_status = lead_status;
  }
  if (notes !== undefined && notes !== null) {
    if (String(notes).length > 8000) {
      return res.status(422).json({ detail: "notes must be at most 8000 characters" });
    }
    business.notes = String(notes);
  }
  business.updated_at = utcNow();
  res.json(business);
});

router.post("/businesses/verify-batch", async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 25) : null;
  let targets = [];
  if (ids && ids.length > 0) {
    targets = ids.map((id) => getBusinessById(String(id))).filter(Boolean);
  } else {
    const limit = Math.max(1, Math.min(25, Number(req.body?.limit || 15)));
    targets = queryBusinesses({ limit: 500 })
      .filter((b) => b.website && !b.website_checked_at)
      .slice(0, limit);
  }
  const updated = await verifyBatchWebsites(targets, 4);
  res.json({ checked: updated.length, items: updated });
});

router.post("/businesses/:id/verify-website", async (req, res) => {
  const business = requireBusiness(req.params.id, res);
  if (!business) return;
  const updated = await verifyBusinessWebsite(business);
  res.json(updated);
});

router.post("/businesses/:id/activity", (req, res) => {
  const business = requireBusiness(req.params.id, res);
  if (!business) return;

  const {
    evidence = [],
    permanently_closed = false,
    temporarily_closed = false,
  } = req.body || {};

  if (!Array.isArray(evidence)) {
    return res.status(422).json({ detail: "evidence must be an array" });
  }

  const parsedEvidence = [];
  for (const item of evidence) {
    if (!item || !EVIDENCE_KINDS.has(item.kind)) {
      return res.status(422).json({ detail: `Unknown evidence kind: ${item?.kind}` });
    }
    const source = String(item.source || "").trim();
    if (!source || source.length > 120) {
      return res.status(422).json({ detail: "evidence source must be 1..120 characters" });
    }
    const observed = new Date(`${item.observed_on}T00:00:00Z`);
    if (Number.isNaN(observed.getTime())) {
      return res.status(422).json({ detail: `Invalid observed_on date: ${item.observed_on}` });
    }
    parsedEvidence.push({ source, kind: item.kind, date: observed });
  }

  applyActivityEvidence(
    business,
    parsedEvidence,
    Boolean(permanently_closed),
    Boolean(temporarily_closed)
  );
  res.json(business);
});

router.get("/stats", (_req, res) => {
  res.json(computeStats());
});

router.get("/export", (req, res) => {
  const format = String(req.query.format || "csv");
  if (format !== "csv" && format !== "json") {
    return res.status(422).json({ detail: "format must be 'csv' or 'json'" });
  }
  const category = req.query.category ? String(req.query.category) : undefined;
  const country = req.query.country ? String(req.query.country) : undefined;
  const jobId = req.query.job_id ? String(req.query.job_id) : undefined;
  let ids;
  if (jobId) {
    const job = getJobById(jobId);
    ids = new Set(job?.business_ids || []);
  }
  const rows = getAllBusinessesForExport({ category, country, ids });
  const { mediaType, body } = exportBusinesses(rows, format);
  res.setHeader("Content-Type", mediaType);
  res.setHeader("Content-Disposition", `attachment; filename="leadatlas-export.${format}"`);
  res.send(body);
});

export default router;
