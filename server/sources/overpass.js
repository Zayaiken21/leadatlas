// OpenStreetMap discovery through geocoding (Nominatim/Photon/Open-Meteo) + public Overpass API mirrors.
// ODbL, attribution required.

import { settings } from "../config.js";
import { haversineM } from "../matching.js";
import { SourceError } from "./base.js";

const METERS_PER_MILE = 1609.344;

export const CATEGORY_TAGS = {
  accounting_firms: [["office", "accountant"]],
  architects: [["office", "architect"]],
  automotive_services: [["shop", "car_repair"], ["shop", "tyres"], ["shop", "car_parts"], ["amenity", "car_wash"]],
  bakeries: [["shop", "bakery"], ["shop", "pastry"]],
  barbershops: [["shop", "barber"], ["shop", "hairdresser"]],
  bars_pubs: [["amenity", "bar"], ["amenity", "pub"]],
  beauty_salons: [["shop", "beauty"], ["shop", "cosmetics"], ["shop", "nails"]],
  bookstores: [["shop", "books"]],
  car_dealerships: [["shop", "car"], ["shop", "motorcycle"]],
  childcare_providers: [["amenity", "kindergarten"], ["amenity", "childcare"]],
  cleaning_services: [["craft", "cleaning"], ["office", "cleaning"]],
  clothing_stores: [["shop", "clothes"], ["shop", "shoes"], ["shop", "boutique"], ["shop", "tailor"]],
  contractors: [["craft", "builder"], ["craft", "carpenter"], ["craft", "painter"], ["craft", "mason"], ["office", "construction_company"]],
  coworking_spaces: [["amenity", "coworking_space"], ["office", "coworking"]],
  dentists: [["amenity", "dentist"]],
  electricians: [["craft", "electrician"]],
  electronics_shops: [["shop", "electronics"], ["shop", "computer"], ["shop", "mobile_phone"], ["craft", "electronics_repair"]],
  florists: [["shop", "florist"]],
  furniture_stores: [["shop", "furniture"], ["shop", "interior_decoration"]],
  grocery_markets: [["shop", "supermarket"], ["shop", "convenience"], ["shop", "greengrocer"], ["shop", "butcher"]],
  gyms: [["leisure", "fitness_centre"], ["leisure", "sports_centre"], ["leisure", "yoga"]],
  hardware_stores: [["shop", "hardware"], ["shop", "doityourself"], ["shop", "paint"]],
  hotels: [["tourism", "hotel"], ["tourism", "guest_house"], ["tourism", "motel"], ["tourism", "hostel"]],
  hvac_services: [["craft", "hvac"], ["craft", "heating_engineer"]],
  insurance_agencies: [["office", "insurance"]],
  it_services: [["office", "it"], ["office", "software"]],
  jewelry_stores: [["shop", "jewelry"], ["shop", "watches"]],
  landscaping: [["craft", "gardener"], ["office", "landscape_architect"]],
  laundry_services: [["shop", "laundry"], ["shop", "dry_cleaning"]],
  law_firms: [["office", "lawyer"], ["office", "notary"]],
  locksmiths: [["craft", "locksmith"]],
  medical_clinics: [["amenity", "clinic"], ["amenity", "doctors"], ["healthcare", "clinic"]],
  opticians: [["shop", "optician"]],
  pet_services: [["shop", "pet"], ["shop", "pet_grooming"]],
  pharmacies: [["amenity", "pharmacy"]],
  photography: [["shop", "photo"]],
  plumbers: [["craft", "plumber"]],
  printing_services: [["shop", "copyshop"], ["craft", "printer"]],
  real_estate_agencies: [["office", "estate_agent"]],
  restaurants: [["amenity", "restaurant"], ["amenity", "cafe"], ["amenity", "fast_food"]],
  roofing: [["craft", "roofer"]],
  schools_tutoring: [["amenity", "language_school"], ["amenity", "music_school"], ["amenity", "driving_school"]],
  spas_wellness: [["shop", "massage"], ["leisure", "spa"]],
  travel_agencies: [["shop", "travel_agency"], ["office", "travel_agent"]],
  veterinarians: [["amenity", "veterinary"]],
};

export const ALL_CATEGORIES_KEY = "all";

const TAG_TO_CATEGORY = (() => {
  const map = new Map();
  for (const [cat, pairs] of Object.entries(CATEGORY_TAGS)) {
    for (const [k, v] of pairs) {
      const id = `${k}=${v}`;
      if (!map.has(id)) map.set(id, cat);
    }
  }
  return map;
})();

function groupTagPairs(pairs) {
  const byKey = new Map();
  for (const [k, v] of pairs) {
    if (!byKey.has(k)) byKey.set(k, new Set());
    byKey.get(k).add(v);
  }
  return [...byKey.entries()].map(([k, values]) => [k, [...values]]);
}

const ALL_CATEGORY_GROUPS = (() => {
  const pairs = [];
  for (const list of Object.values(CATEGORY_TAGS)) {
    for (const pair of list) pairs.push(pair);
  }
  return groupTagPairs(pairs);
})();

function inferCategoryFromTags(tags = {}) {
  for (const [key, val] of Object.entries(tags)) {
    const match = TAG_TO_CATEGORY.get(`${key}=${val}`);
    if (match) return match;
  }
  return "other";
}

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

// Simplified NYC 5-borough polygons [lon, lat] ordered to resolve exact borough instantaneously.
const NYC_BOROUGH_POLYGONS = [
  {
    name: "Staten Island",
    poly: [
      [-74.260, 40.495], [-74.245, 40.558], [-74.205, 40.605], [-74.165, 40.648],
      [-74.070, 40.651], [-74.046, 40.625], [-74.052, 40.578], [-74.115, 40.525],
      [-74.195, 40.492],
    ],
  },
  {
    name: "Manhattan",
    poly: [
      [-74.022, 40.698], [-74.018, 40.752], [-73.968, 40.818], [-73.930, 40.878],
      [-73.908, 40.874], [-73.934, 40.800], [-73.940, 40.775], [-73.968, 40.742],
      [-73.972, 40.710], [-74.012, 40.697],
    ],
  },
  {
    name: "Bronx",
    poly: [
      [-73.934, 40.800], [-73.930, 40.878], [-73.918, 40.919], [-73.810, 40.915],
      [-73.760, 40.885], [-73.770, 40.815], [-73.815, 40.795], [-73.888, 40.788],
      [-73.922, 40.795],
    ],
  },
  {
    name: "Brooklyn",
    poly: [
      [-74.046, 40.566], [-74.044, 40.648], [-73.998, 40.698], [-73.965, 40.739],
      [-73.928, 40.728], [-73.912, 40.706], [-73.875, 40.694], [-73.854, 40.645],
      [-73.875, 40.576], [-73.955, 40.562],
    ],
  },
  {
    name: "Queens",
    poly: [
      [-73.965, 40.739], [-73.930, 40.782], [-73.885, 40.792], [-73.785, 40.805],
      [-73.700, 40.755], [-73.700, 40.648], [-73.738, 40.548], [-73.850, 40.556],
      [-73.940, 40.550], [-73.860, 40.645], [-73.875, 40.694], [-73.912, 40.706],
      [-73.928, 40.728],
    ],
  },
];

function pointInPolygon(lon, lat, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect =
      yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function detectNycBorough(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < 40.47 || lat > 40.93 || lon < -74.27 || lon > -73.68) return null;
  for (const b of NYC_BOROUGH_POLYGONS) {
    if (pointInPolygon(lon, lat, b.poly)) return b.name;
  }
  return null;
}

function resolveBusinessCity(tags, lat, lon, areaMeta) {
  const explicitBorough = tags["addr:borough"];
  if (explicitBorough) return explicitBorough;

  const rawCity = String(
    tags["addr:city"] || tags["addr:town"] || tags["addr:village"] || tags["addr:hamlet"] || ""
  ).trim();
  const isGenericNyc =
    !rawCity || /^(new york|new york city|nyc|ny)$/i.test(rawCity);

  const nycBorough = detectNycBorough(Number(lat), Number(lon));
  if (nycBorough && isGenericNyc) {
    return nycBorough;
  }

  return (
    rawCity ||
    tags["addr:suburb"] ||
    tags["addr:district"] ||
    tags["addr:city_district"] ||
    tags["addr:subdistrict"] ||
    tags["addr:ward"] ||
    tags["addr:quarter"] ||
    tags["addr:neighbourhood"] ||
    tags["addr:municipality"] ||
    tags["is_in:city"] ||
    areaMeta?.city ||
    (!isBroadPlaceType(areaMeta?.placeType) ? areaMeta?.name : "") ||
    ""
  );
}

export function parseElements(payload, category, areaMeta = null) {
  const records = [];
  const isBroad = isBroadPlaceType(areaMeta?.placeType);
  const hasCenter =
    !isBroad &&
    Number.isFinite(areaMeta?.centerLat) &&
    Number.isFinite(areaMeta?.centerLon);

  for (const element of payload?.elements || []) {
    const tags = element.tags || {};
    const localName = String(tags.name || "").trim();
    const enName = String(tags["name:en"] || "").trim();
    const name =
      localName && enName && localName.toLowerCase() !== enName.toLowerCase()
        ? `${localName} (${enName})`
        : localName || enName || String(tags["official_name"] || "").trim();
    if (!name) continue;
    const center = element.center || {};
    const lat = element.lat ?? center.lat ?? null;
    const lon = element.lon ?? center.lon ?? null;
    const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
    const address = [street, tags["addr:postcode"]].filter(Boolean).join(", ");
    const phones = extractOsmPhones(tags);
    const city = resolveBusinessCity(tags, lat, lon, areaMeta);
    const region =
      tags["addr:state"] ||
      tags["addr:province"] ||
      tags["addr:prefecture"] ||
      tags["addr:county"] ||
      areaMeta?.state ||
      "";
    const country = tags["addr:country"] || areaMeta?.country || "";
    const distanceMiles =
      hasCenter && Number.isFinite(Number(lat)) && Number.isFinite(Number(lon))
        ? roundMiles(haversineM(areaMeta.centerLat, areaMeta.centerLon, Number(lat), Number(lon)))
        : null;

    const resolvedCategory =
      category === ALL_CATEGORIES_KEY ? inferCategoryFromTags(tags) : category;

    records.push({
      source_id: `${element.type || "node"}/${element.id}`,
      name,
      category: resolvedCategory,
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
  ["bk", "Brooklyn"],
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
  ["cdmx", "Mexico City"],
  ["df", "Mexico City"],
  ["rio", "Rio de Janeiro"],
  ["sp", "São Paulo"],
  ["sao paulo", "São Paulo"],
  ["joburg", "Johannesburg"],
  ["hk", "Hong Kong"],
  ["bangalore", "Bengaluru"],
  ["uk", "United Kingdom"],
  ["gb", "United Kingdom"],
  ["usa", "United States"],
  ["us", "United States"],
  ["uae", "United Arab Emirates"],
  ["ksa", "Saudi Arabia"],
  ["saudi", "Saudi Arabia"],
  ["nz", "New Zealand"],
  ["de", "Germany"],
  ["fr", "France"],
  ["es", "Spain"],
  ["it", "Italy"],
  ["jp", "Japan"],
  ["au", "Australia"],
  ["ca", "Canada"],
  ["br", "Brazil"],
  ["mx", "Mexico"],
  ["ng", "Nigeria"],
  ["gh", "Ghana"],
  ["ke", "Kenya"],
  ["in", "India"],
  ["za", "South Africa"],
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

function formatPlaceLabel(parts) {
  const seen = new Set();
  const out = [];
  for (const part of parts) {
    const cleaned = String(part || "").trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out.join(", ");
}

function buildBboxMeta(south, north, west, east, extra = {}) {
  const centerLat = (south + north) / 2;
  const centerLon = (west + east) / 2;
  return {
    type: "bbox",
    south,
    north,
    west,
    east,
    centerLat,
    centerLon,
    searchRadiusMiles: null,
    searchAreaLabel: extra.searchAreaLabel || extra.name || "",
    ...extra,
  };
}

const BROAD_PLACE_TYPES = new Set([
  "country",
  "state",
  "province",
  "region",
  "territory",
  "administrative",
]);

function isBroadPlaceType(placeType) {
  return BROAD_PLACE_TYPES.has(String(placeType || "").toLowerCase());
}

async function resolveArea(areaName) {
  const canonical = normalizeAreaInput(areaName);
  const headers = {
    "User-Agent": settings.userAgent,
    Accept: "application/json",
    "Accept-Language": "en",
  };
  const timeoutMs = 6000;

  // 1) Try Nominatim first — best administrative relations (exact city, state, or country boundaries).
  try {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(canonical)}&format=json&addressdetails=1&accept-language=en&limit=1`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) {
      const data = await res.json();
      const first = Array.isArray(data) ? data[0] : null;
      if (first) {
        const addr = first.address || {};
        const placeType = String(first.addresstype || first.type || "").toLowerCase();
        const broad = isBroadPlaceType(placeType);
        const city = broad
          ? ""
          : addr.city || addr.town || addr.village || addr.municipality || addr.borough || first.name || canonical;
        const state = placeType === "country" ? "" : addr.state || addr.region || (placeType === "state" ? first.name || canonical : "");
        const country = addr.country || (placeType === "country" ? first.name || canonical : "");
        const label =
          placeType === "country"
            ? formatPlaceLabel([country || first.name || canonical])
            : broad
            ? formatPlaceLabel([state || first.name || canonical, country])
            : formatPlaceLabel([city, state, country]);
        const bbox = parseBbox(first.boundingbox);
        const centerLat = Number(first.lat);
        const centerLon = Number(first.lon);

        // Prefer the exact OSM administrative boundary relation so city/state/country searches match true borders.
        if (first.osm_type === "relation" && first.osm_id) {
          return {
            type: "relation",
            id: Number(first.osm_id),
            placeType,
            name: first.name || canonical,
            city,
            state,
            country,
            centerLat: Number.isFinite(centerLat) ? centerLat : null,
            centerLon: Number.isFinite(centerLon) ? centerLon : null,
            bbox,
            searchRadiusMiles: null,
            searchAreaLabel: label || first.name || canonical,
          };
        }
        if (bbox) {
          return buildBboxMeta(bbox[0], bbox[1], bbox[2], bbox[3], {
            placeType,
            name: first.name || canonical,
            city,
            state,
            country,
            searchAreaLabel: label || first.name || canonical,
          });
        }
      }
    }
  } catch {
    // Fall through to Photon backup
  }

  // 2) Try Photon geocoder backup, restricted to places so we don't pick a random building.
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(canonical)}&limit=5&osm_tag=place&lang=en`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) {
      const data = await res.json();
      const features = Array.isArray(data?.features) ? data.features : [];
      const wanted = canonical.toLowerCase();
      const best =
        features.find((f) => String(f?.properties?.name || "").toLowerCase() === wanted) ||
        features[0] ||
        null;
      if (best) {
        const props = best.properties || {};
        const placeType = String(props.osm_value || props.type || "").toLowerCase();
        const broad = isBroadPlaceType(placeType);
        const city = broad ? "" : props.city || props.name || canonical;
        const state = placeType === "country" ? "" : props.state || (placeType === "state" ? props.name || canonical : "");
        const country = props.country || (placeType === "country" ? props.name || canonical : "");
        const label =
          placeType === "country"
            ? formatPlaceLabel([country || props.name || canonical])
            : broad
            ? formatPlaceLabel([state || props.name || canonical, country])
            : formatPlaceLabel([city, state, country]);
        const coords = Array.isArray(best.geometry?.coordinates) ? best.geometry.coordinates : null;
        const centerLon = coords ? Number(coords[0]) : null;
        const centerLat = coords ? Number(coords[1]) : null;

        if (props.osm_type === "R" && props.osm_id) {
          return {
            type: "relation",
            id: Number(props.osm_id),
            placeType,
            name: props.name || canonical,
            city,
            state,
            country,
            centerLat: Number.isFinite(centerLat) ? centerLat : null,
            centerLon: Number.isFinite(centerLon) ? centerLon : null,
            searchRadiusMiles: null,
            searchAreaLabel: label || props.name || canonical,
          };
        }

        if (Array.isArray(props.extent)) {
          const [west, north, east, south] = props.extent.map(Number);
          if ([west, north, east, south].every(Number.isFinite)) {
            return buildBboxMeta(south, north, west, east, {
              placeType,
              name: props.name || canonical,
              city,
              state,
              country,
              searchAreaLabel: label || props.name || canonical,
            });
          }
        }
      }
    }
  } catch {
    // Fall through to Open-Meteo geocoding
  }

  // 3) Try Open-Meteo Geocoding for metadata, then query Overpass by administrative boundary (no fixed radius).
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(canonical)}&count=1&format=json`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) {
      const data = await res.json();
      const first = data?.results?.[0];
      const lat = Number(first?.latitude);
      const lon = Number(first?.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        const isCountry = /^PCLI/i.test(String(first?.feature_code || ""));
        const isState = /^ADM1/i.test(String(first?.feature_code || ""));
        const broad = isCountry || isState;
        const name = first?.name || canonical;
        const city = broad ? "" : name;
        const state = isCountry ? "" : first?.admin1 || (isState ? name : "");
        const country = first?.country || (isCountry ? name : "");
        const label = isCountry
          ? formatPlaceLabel([country || name])
          : isState
          ? formatPlaceLabel([state || name, country])
          : formatPlaceLabel([city, state, country]);
        return {
          type: "area_name",
          placeType: isCountry ? "country" : isState ? "state" : "city",
          centerLat: lat,
          centerLon: lon,
          name,
          city,
          state,
          country,
          original: String(areaName || "").trim(),
          searchRadiusMiles: null,
          searchAreaLabel: label || name,
        };
      }
    }
  } catch {
    // Fall through to case-insensitive Overpass area match
  }

  return {
    type: "area_name",
    name: canonical,
    city: "",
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
    if (query.category !== ALL_CATEGORIES_KEY && !this.categories.has(query.category)) {
      throw new Error(`${this.name} does not support category '${query.category}'`);
    }
    if (/["\\\n\r]/.test(query.area_name)) {
      throw new Error("Area name contains characters that are not allowed");
    }
  }

  buildQuery(query, resolved = null) {
    const isAll = query.category === ALL_CATEGORIES_KEY;
    const groups = isAll
      ? ALL_CATEGORY_GROUPS
      : groupTagPairs(CATEGORY_TAGS[query.category]);
    const broad = isBroadPlaceType(resolved?.placeType);
    const timeoutSec = broad || isAll ? 45 : 25;
    const makeClauses = (suffix) =>
      groups
        .map(([key, values]) =>
          values.length === 1
            ? `nwr["${key}"="${values[0]}"]${suffix};`
            : `nwr["${key}"~"^(${values.join("|")})$"]${suffix};`
        )
        .join("");

    if (resolved?.type === "relation") {
      const areaId = 3600000000 + resolved.id;
      return `[out:json][timeout:${timeoutSec}];area(${areaId})->.searchArea;(${makeClauses("(area.searchArea)")});out center ${query.limit};`;
    }
    if (resolved?.type === "bbox") {
      const filter = `(${resolved.south},${resolved.west},${resolved.north},${resolved.east})`;
      return `[out:json][timeout:${timeoutSec}];(${makeClauses(filter)});out center ${query.limit};`;
    }

    const name = resolved?.name || normalizeAreaInput(query.area_name);
    const escaped = escapeOverpassRegex(name);
    const origEscaped = escapeOverpassRegex(resolved?.original || query.area_name);
    const areaMatchers =
      `area["name"~"^${escaped}$",i]["boundary"="administrative"];` +
      `area["short_name"~"^${origEscaped}$",i]["boundary"="administrative"];`;
    return (
      `[out:json][timeout:${timeoutSec}];` +
      `(${areaMatchers})->.searchArea;` +
      `(${makeClauses("(area.searchArea)")});out center ${query.limit};`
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
      const isBroad = isBroadPlaceType(resolved?.placeType);
      let centerLat = resolved?.centerLat ?? null;
      let centerLon = resolved?.centerLon ?? null;
      if (!Number.isFinite(centerLat) || !Number.isFinite(centerLon)) {
        const coords = records.filter((r) => Number.isFinite(r.latitude) && Number.isFinite(r.longitude));
        if (coords.length > 0) {
          centerLat = coords.reduce((sum, r) => sum + r.latitude, 0) / coords.length;
          centerLon = coords.reduce((sum, r) => sum + r.longitude, 0) / coords.length;
          if (!isBroad) {
            for (const rec of records) {
              rec.distance_miles = roundMiles(haversineM(centerLat, centerLon, rec.latitude, rec.longitude));
            }
          }
        }
      }
      const distanceOrigin = !isBroad && (resolved?.city || resolved?.name)
        ? `${resolved.city || resolved.name} center`
        : null;

      return {
        records,
        meta: {
          resolved_area_name: resolved?.searchAreaLabel || resolved?.name || query.area_name,
          search_radius_miles: null,
          search_area_label: resolved?.searchAreaLabel || resolved?.name || query.area_name,
          search_distance_origin: distanceOrigin,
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
