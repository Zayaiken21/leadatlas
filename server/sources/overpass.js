// OpenStreetMap discovery through geocoding (Nominatim/Photon/Open-Meteo) + public Overpass API mirrors.
// ODbL, attribution required.

import { settings } from "../config.js";
import { haversineM } from "../matching.js";
import { SourceError } from "./base.js";

const METERS_PER_MILE = 1609.344;

export const CATEGORY_TAGS = {
  restaurants: [["amenity", "restaurant"], ["amenity", "cafe"], ["amenity", "fast_food"]],
  automotive_services: [["shop", "car_repair"]],
  plumbers: [["craft", "plumber"]],
  electricians: [["craft", "electrician"]],
  dentists: [["amenity", "dentist"]],
  barbershops: [["shop", "barber"], ["shop", "hairdresser"]],
  beauty_salons: [["shop", "beauty"]],
  gyms: [["leisure", "fitness_centre"]],
  hotels: [["tourism", "hotel"]],
  law_firms: [["office", "lawyer"]],
  accounting_firms: [["office", "accountant"]],
  real_estate_agencies: [["office", "estate_agent"]],
  clothing_stores: [["shop", "clothes"]],
  childcare_providers: [["amenity", "kindergarten"]],
  photography: [["shop", "photo"]],
};

export const ATTRIBUTION = "© OpenStreetMap contributors (ODbL 1.0), openstreetmap.org/copyright";

export const EXPORTABLE = new Set([
  "name",
  "address",
  "city",
  "region",
  "country",
  "phone",
  "email",
  "website",
  "latitude",
  "longitude",
]);

function normalizePhoneKey(raw) {
  let digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  return digits;
}

export function extractOsmPhones(tags = {}) {
  const fields = [
    tags.phone,
    tags["contact:phone"],
    tags.mobile,
    tags["contact:mobile"],
    tags["phone:mobile"],
    tags["contact:whatsapp"],
  ];
  const seen = new Set();
  const phones = [];
  for (const field of fields) {
    if (!field) continue;
    for (const part of String(field).split(/[;|,]/)) {
      const cleaned = part.trim().replace(/\s+/g, " ");
      const key = normalizePhoneKey(cleaned);
      if (key.length < 7 || key.length > 15 || seen.has(key)) continue;
      seen.add(key);
      phones.push(cleaned);
    }
  }
  return phones;
}

function roundMiles(meters) {
  if (!Number.isFinite(meters) || meters < 0) return null;
  return Math.round((meters / METERS_PER_MILE) * 10) / 10;
}

export function parseElements(payload, category, areaMeta = null) {
  const records = [];
  const hasCenter =
    Number.isFinite(areaMeta?.centerLat) && Number.isFinite(areaMeta?.centerLon);

  for (const element of payload?.elements || []) {
    const tags = element.tags || {};
    const name = String(tags.name || "").trim();
    if (!name) continue;
    const center = element.center || {};
    const lat = element.lat ?? center.lat ?? null;
    const lon = element.lon ?? center.lon ?? null;
    const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
    const address = [street, tags["addr:postcode"]].filter(Boolean).join(", ");
    const phones = extractOsmPhones(tags);
    const city =
      tags["addr:city"] ||
      tags["addr:town"] ||
      tags["addr:village"] ||
      tags["addr:hamlet"] ||
      tags["addr:borough"] ||
      tags["addr:suburb"] ||
      tags["is_in:city"] ||
      areaMeta?.city ||
      areaMeta?.name ||
      "";
    const region =
      tags["addr:state"] || tags["addr:province"] || areaMeta?.state || "";
    const country = tags["addr:country"] || areaMeta?.country || "";
    const distanceMiles =
      hasCenter && Number.isFinite(Number(lat)) && Number.isFinite(Number(lon))
        ? roundMiles(haversineM(areaMeta.centerLat, areaMeta.centerLon, Number(lat), Number(lon)))
        : null;

    records.push({
      source_id: `${element.type || "node"}/${element.id}`,
      name,
      category,
      country,
      region,
      city,
      address,
      phone: phones[0] || null,
      phones,
      phone_sources: phones.length > 0 ? ["openstreetmap"] : [],
      email: tags.email || tags["contact:email"] || null,
      website: tags.website || tags["contact:website"] || null,
      latitude: lat !== null ? Number(lat) : null,
      longitude: lon !== null ? Number(lon) : null,
      distance_miles: distanceMiles,
      has_online_booking:
        ["yes", "only", "required"].includes(tags.reservation) || tags.booking === "yes",
    });
  }
  return records;
}

const RETRY_DELAYS_MS = [1500];
const BUSY_STATUSES = new Set([429, 502, 503, 504]);

// Prioritize fast, reliable public Overpass mirrors ahead of frequently overloaded defaults.
const FALLBACK_ENDPOINTS = [
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://maps.vk.com/osm/tools/overpass/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

function endpoints() {
  const configured = process.env.OVERPASS_URL ? [settings.overpassUrl] : [];
  return [...new Set([...configured, ...FALLBACK_ENDPOINTS])];
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractOverpassError(text) {
  const match = String(text || "").match(/<strong[^>]*>\s*Error\s*<\/strong>\s*:?\s*([^<]+)/i);
  if (match) return match[1].replace(/\s+/g, " ").trim().slice(0, 160);
  const remark = String(text || "").match(/"remark"\s*:\s*"([^"]+)"/);
  if (remark) return remark[1].slice(0, 160);
  return (
    String(text || "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120) || "empty response"
  );
}

const AREA_ALIASES = new Map([
  ["nyc", "New York"],
  ["ny city", "New York"],
  ["new york city", "New York"],
  ["la", "Los Angeles"],
  ["l.a.", "Los Angeles"],
  ["sf", "San Francisco"],
  ["bay area", "San Francisco"],
  ["dc", "Washington"],
  ["d.c.", "Washington"],
  ["washington dc", "Washington"],
  ["washington d.c.", "Washington"],
  ["philly", "Philadelphia"],
  ["chi", "Chicago"],
  ["atl", "Atlanta"],
  ["vegas", "Las Vegas"],
  ["nola", "New Orleans"],
  ["uk", "United Kingdom"],
  ["usa", "United States"],
  ["us", "United States"],
  ["uae", "United Arab Emirates"],
  ["bk", "Brooklyn"],
]);

function normalizeAreaInput(raw) {
  const trimmed = String(raw || "").trim();
  const alias = AREA_ALIASES.get(trimmed.toLowerCase());
  return alias || trimmed;
}

function escapeOverpassRegex(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseBbox(raw) {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const nums = raw.map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return null;
  return nums; // [south, north, west, east]
}

function buildBboxMeta(south, north, west, east, extra = {}) {
  const centerLat = (south + north) / 2;
  const centerLon = (west + east) / 2;
  const heightM = haversineM(south, centerLon, north, centerLon);
  const widthM = haversineM(centerLat, west, centerLat, east);
  const heightMi = roundMiles(heightM);
  const widthMi = roundMiles(widthM);
  const radiusMi = roundMiles(Math.hypot(heightM, widthM) / 2);
  return {
    type: "bbox",
    south,
    north,
    west,
    east,
    centerLat,
    centerLon,
    searchRadiusMiles: radiusMi,
    searchAreaLabel: `${widthMi} × ${heightMi} mi (${radiusMi} mi radius)`,
    ...extra,
  };
}

async function resolveArea(areaName) {
  const canonical = normalizeAreaInput(areaName);
  const headers = {
    "User-Agent": settings.userAgent,
    Accept: "application/json",
  };
  const timeoutMs = 6000;

  // 1) Try Nominatim first — best administrative bounding boxes + address details.
  try {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(canonical)}&format=json&addressdetails=1&limit=1`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) {
      const data = await res.json();
      const first = Array.isArray(data) ? data[0] : null;
      if (first) {
        const addr = first.address || {};
        const city = addr.city || addr.town || addr.village || addr.municipality || first.name || canonical;
        const state = addr.state || addr.region || "";
        const country = addr.country || "";
        const bbox = parseBbox(first.boundingbox);
        if (bbox) {
          return buildBboxMeta(bbox[0], bbox[1], bbox[2], bbox[3], {
            name: first.name || canonical,
            city,
            state,
            country,
          });
        }
        if (first.osm_type === "relation" && first.osm_id) {
          return {
            type: "relation",
            id: Number(first.osm_id),
            name: first.name || canonical,
            city,
            state,
            country,
            centerLat: Number(first.lat),
            centerLon: Number(first.lon),
            searchRadiusMiles: null,
            searchAreaLabel: city,
          };
        }
      }
    }
  } catch {
    // Fall through to Photon backup
  }

  // 2) Try Photon geocoder backup, restricted to places so we don't pick a random building.
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(canonical)}&limit=5&osm_tag=place`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) {
      const data = await res.json();
      const features = Array.isArray(data?.features) ? data.features : [];
      const wanted = canonical.toLowerCase();
      const best =
        features.find(
          (f) => String(f?.properties?.name || "").toLowerCase() === wanted && Array.isArray(f?.properties?.extent)
        ) ||
        features.find((f) => Array.isArray(f?.properties?.extent)) ||
        null;
      if (best) {
        const [west, north, east, south] = best.properties.extent.map(Number);
        if ([west, north, east, south].every(Number.isFinite)) {
          const props = best.properties || {};
          return buildBboxMeta(south, north, west, east, {
            name: props.city || props.name || canonical,
            city: props.city || props.name || canonical,
            state: props.state || "",
            country: props.country || "",
          });
        }
      }
    }
  } catch {
    // Fall through to Open-Meteo geocoding
  }

  // 3) Try Open-Meteo Geocoding (no API key, friendly on shared cloud IPs like Render).
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(canonical)}&count=1&format=json`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) {
      const data = await res.json();
      const first = data?.results?.[0];
      const lat = Number(first?.latitude);
      const lon = Number(first?.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        const radius = (first?.population || 0) >= 1_000_000 ? 18000 : 12000;
        const radiusMi = roundMiles(radius);
        return {
          type: "around",
          lat,
          lon,
          radius,
          centerLat: lat,
          centerLon: lon,
          name: first?.name || canonical,
          city: first?.name || canonical,
          state: first?.admin1 || "",
          country: first?.country || "",
          searchRadiusMiles: radiusMi,
          searchAreaLabel: `${radiusMi} mi radius`,
        };
      }
    }
  } catch {
    // Fall through to case-insensitive Overpass area match
  }

  return {
    type: "area_name",
    name: canonical,
    city: canonical,
    state: "",
    country: "",
    original: String(areaName || "").trim(),
    searchRadiusMiles: null,
    searchAreaLabel: canonical,
  };
}

export class OverpassAdapter {
  constructor() {
    this.name = "openstreetmap_overpass";
    this.attribution = ATTRIBUTION;
    this.exportFields = EXPORTABLE;
    this.categories = new Set(Object.keys(CATEGORY_TAGS));
  }

  validate(query) {
    if (!this.categories.has(query.category)) {
      throw new Error(`${this.name} does not support category '${query.category}'`);
    }
    if (/["\\\n\r]/.test(query.area_name)) {
      throw new Error("Area name contains characters that are not allowed");
    }
  }

  buildQuery(query, resolved = null) {
    const tags = CATEGORY_TAGS[query.category];
    if (resolved?.type === "bbox") {
      const filter = `(${resolved.south},${resolved.west},${resolved.north},${resolved.east})`;
      const clauses = tags.map(([key, value]) => `nwr["${key}"="${value}"]${filter};`).join("");
      return `[out:json][timeout:25];(${clauses});out center ${query.limit};`;
    }
    if (resolved?.type === "around") {
      const filter = `(around:${resolved.radius},${resolved.lat},${resolved.lon})`;
      const clauses = tags.map(([key, value]) => `nwr["${key}"="${value}"]${filter};`).join("");
      return `[out:json][timeout:25];(${clauses});out center ${query.limit};`;
    }
    if (resolved?.type === "relation") {
      const areaId = 3600000000 + resolved.id;
      const clauses = tags.map(([key, value]) => `nwr["${key}"="${value}"](area.searchArea);`).join("");
      return `[out:json][timeout:25];area(${areaId})->.searchArea;(${clauses});out center ${query.limit};`;
    }

    const name = resolved?.name || normalizeAreaInput(query.area_name);
    const escaped = escapeOverpassRegex(name);
    const origEscaped = escapeOverpassRegex(resolved?.original || query.area_name);
    const clauses = tags
      .map(([key, value]) => `nwr["${key}"="${value}"](area.searchArea);`)
      .join("");
    const areaMatchers =
      `area["name"~"^${escaped}$",i]["boundary"="administrative"];` +
      `area["short_name"~"^${origEscaped}$",i]["boundary"="administrative"];`;
    return (
      "[out:json][timeout:25];" +
      `(${areaMatchers})->.searchArea;` +
      `(${clauses});out center ${query.limit};`
    );
  }

  async searchWithMeta(query) {
    this.validate(query);
    const resolved = await resolveArea(query.area_name);
    const ql = this.buildQuery(query, resolved);
    const body = new URLSearchParams({ data: ql }).toString();
    const headers = {
      "User-Agent": settings.userAgent,
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    };
    const timeoutMs = Math.max(20, settings.httpTimeoutSeconds + 15) * 1000;
    const failures = [];

    for (const url of endpoints()) {
      let host = url;
      try {
        host = new URL(url).host;
      } catch {
        // leave as url
      }
      let response = null;
      let retryableXml = false;

      for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
        retryableXml = false;
        try {
          response = await fetch(url, {
            method: "POST",
            headers,
            body,
            signal: AbortSignal.timeout(timeoutMs),
          });
        } catch (err) {
          failures.push(`${host}: connection failed (${err?.name || "Error"})`);
          response = null;
          break;
        }
        if (BUSY_STATUSES.has(response.status) && attempt < RETRY_DELAYS_MS.length) {
          await sleep(RETRY_DELAYS_MS[attempt]);
          continue;
        }
        break;
      }

      if (!response) continue;
      if (BUSY_STATUSES.has(response.status) || response.status >= 500) {
        failures.push(`${host}: busy or failing (HTTP ${response.status})`);
        continue;
      }
      if (response.status >= 400) {
        if (response.status === 403 || response.status === 406) {
          failures.push(`${host}: rejected request (HTTP ${response.status})`);
          continue;
        }
        throw new SourceError(`Overpass rejected the query (HTTP ${response.status})`);
      }

      const text = await response.text();
      let payload;
      try {
        payload = JSON.parse(text);
      } catch {
        const msg = extractOverpassError(text);
        if (msg.includes("osm3s_osm_base") || msg.toLowerCase().includes("timed out")) {
          retryableXml = true;
        }
        failures.push(`${host}: ${msg}${retryableXml ? " (server error)" : ""}`);
        continue;
      }

      if (payload?.remark && (!Array.isArray(payload.elements) || payload.elements.length === 0)) {
        failures.push(`${host}: ${String(payload.remark).slice(0, 140)}`);
        continue;
      }

      const records = parseElements(payload, query.category, resolved);
      // Compute center if area_name fallback didn't have one
      let centerLat = resolved?.centerLat ?? null;
      let centerLon = resolved?.centerLon ?? null;
      if (!Number.isFinite(centerLat) || !Number.isFinite(centerLon)) {
        const coords = records.filter((r) => Number.isFinite(r.latitude) && Number.isFinite(r.longitude));
        if (coords.length > 0) {
          centerLat = coords.reduce((sum, r) => sum + r.latitude, 0) / coords.length;
          centerLon = coords.reduce((sum, r) => sum + r.longitude, 0) / coords.length;
          for (const rec of records) {
            rec.distance_miles = roundMiles(haversineM(centerLat, centerLon, rec.latitude, rec.longitude));
          }
        }
      }

      return {
        records,
        meta: {
          resolved_area_name: resolved?.city || resolved?.name || query.area_name,
          search_radius_miles: resolved?.searchRadiusMiles ?? null,
          search_area_label: resolved?.searchAreaLabel || query.area_name,
          search_center_lat: centerLat,
          search_center_lon: centerLon,
        },
      };
    }

    throw new SourceError(`All Overpass servers failed: ${failures.join("; ")}`, true);
  }

  async search(query) {
    const { records } = await this.searchWithMeta(query);
    return records;
  }
}
