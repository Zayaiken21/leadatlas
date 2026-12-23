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
    if (["police", "fire_station", "prison", "courthouse"].includes(tags.amenity)) {
      continue;
    }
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

const BUSY_STATUSES = new Set([429, 502, 503, 504]);

// Prioritize fast, reliable public Overpass mirrors ahead of frequently overloaded defaults.
const FALLBACK_ENDPOINTS = [
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

function endpoints() {
  const configured = process.env.OVERPASS_URL ? [settings.overpassUrl] : [];
  return [...new Set([...configured, ...FALLBACK_ENDPOINTS])];
}

// Spread broad country/state searches across real major cities so queries return fast in 1-4s
// with genuine geographic diversity instead of timing out scanning an entire country relation.
const BROAD_AREA_HUBS = new Map([
  ["united states", ["New York", "Chicago", "Los Angeles", "Miami"]],
  ["usa", ["New York", "Chicago", "Los Angeles", "Miami"]],
  ["canada", ["Toronto", "Vancouver", "Montreal", "Calgary"]],
  ["united kingdom", ["London", "Manchester", "Edinburgh", "Birmingham"]],
  ["england", ["London", "Manchester", "Birmingham", "Bristol"]],
  ["scotland", ["Edinburgh", "Glasgow", "Aberdeen"]],
  ["germany", ["Berlin", "Munich", "Hamburg", "Frankfurt"]],
  ["france", ["Paris", "Lyon", "Marseille", "Toulouse"]],
  ["spain", ["Madrid", "Barcelona", "Valencia", "Seville"]],
  ["italy", ["Rome", "Milan", "Naples", "Turin"]],
  ["netherlands", ["Amsterdam", "Rotterdam", "Utrecht"]],
  ["poland", ["Warsaw", "Krakow", "Gdansk"]],
  ["portugal", ["Lisbon", "Porto"]],
  ["sweden", ["Stockholm", "Gothenburg"]],
  ["norway", ["Oslo", "Bergen"]],
  ["switzerland", ["Zurich", "Geneva", "Basel"]],
  ["australia", ["Sydney", "Melbourne", "Brisbane", "Perth"]],
  ["new zealand", ["Auckland", "Wellington", "Christchurch"]],
  ["japan", ["Tokyo", "Osaka", "Kyoto", "Yokohama"]],
  ["south korea", ["Seoul", "Busan", "Incheon"]],
  ["china", ["Shanghai", "Beijing", "Shenzhen"]],
  ["india", ["Mumbai", "Bengaluru", "New Delhi", "Hyderabad"]],
  ["brazil", ["São Paulo", "Rio de Janeiro", "Belo Horizonte", "Curitiba"]],
  ["mexico", ["Mexico City", "Guadalajara", "Monterrey"]],
  ["argentina", ["Buenos Aires", "Cordoba", "Rosario"]],
  ["colombia", ["Bogota", "Medellin", "Cali"]],
  ["chile", ["Santiago", "Valparaiso"]],
  ["nigeria", ["Lagos", "Abuja", "Port Harcourt", "Ibadan"]],
  ["kenya", ["Nairobi", "Mombasa", "Kisumu"]],
  ["south africa", ["Johannesburg", "Cape Town", "Durban"]],
  ["ghana", ["Accra", "Kumasi"]],
  ["egypt", ["Cairo", "Alexandria"]],
  ["morocco", ["Casablanca", "Marrakech", "Rabat"]],
  ["united arab emirates", ["Dubai", "Abu Dhabi", "Sharjah"]],
  ["saudi arabia", ["Riyadh", "Jeddah"]],
  ["turkey", ["Istanbul", "Ankara", "Izmir"]],
  ["indonesia", ["Jakarta", "Bali", "Surabaya"]],
  ["philippines", ["Manila", "Cebu City", "Davao City"]],
  ["thailand", ["Bangkok", "Chiang Mai", "Phuket"]],
  ["vietnam", ["Ho Chi Minh City", "Hanoi", "Da Nang"]],
  ["malaysia", ["Kuala Lumpur", "George Town"]],
  // Large US states & Canadian provinces
  ["texas", ["Austin, TX", "Houston, TX", "Dallas, TX", "San Antonio, TX"]],
  ["california", ["Los Angeles, CA", "San Francisco, CA", "San Diego, CA", "Sacramento, CA"]],
  ["florida", ["Miami, FL", "Orlando, FL", "Tampa, FL", "Jacksonville, FL"]],
  ["new york", ["New York, NY", "Buffalo, NY", "Rochester, NY"]],
  ["georgia", ["Atlanta, GA", "Savannah, GA", "Augusta, GA"]],
  ["illinois", ["Chicago, IL", "Springfield, IL", "Naperville, IL"]],
  ["pennsylvania", ["Philadelphia, PA", "Pittsburgh, PA"]],
  ["ohio", ["Columbus, OH", "Cleveland, OH", "Cincinnati, OH"]],
  ["north carolina", ["Charlotte, NC", "Raleigh, NC", "Durham, NC"]],
  ["michigan", ["Detroit, MI", "Grand Rapids, MI", "Ann Arbor, MI"]],
  ["arizona", ["Phoenix, AZ", "Tucson, AZ", "Scottsdale, AZ"]],
  ["washington", ["Seattle, WA", "Spokane, WA", "Tacoma, WA"]],
  ["colorado", ["Denver, CO", "Boulder, CO", "Colorado Springs, CO"]],
  ["virginia", ["Richmond, VA", "Virginia Beach, VA", "Arlington, VA"]],
  ["massachusetts", ["Boston, MA", "Cambridge, MA", "Worcester, MA"]],
  ["tennessee", ["Nashville, TN", "Memphis, TN", "Knoxville, TN"]],
  ["nevada", ["Las Vegas, NV", "Reno, NV"]],
  ["oregon", ["Portland, OR", "Eugene, OR"]],
  ["minnesota", ["Minneapolis, MN", "Saint Paul, MN"]],
  ["missouri", ["Kansas City, MO", "St. Louis, MO"]],
  ["maryland", ["Baltimore, MD", "Bethesda, MD"]],
  ["new jersey", ["Newark, NJ", "Jersey City, NJ", "Hoboken, NJ"]],
  ["ontario", ["Toronto", "Ottawa", "Hamilton"]],
  ["quebec", ["Montreal", "Quebec City"]],
  ["british columbia", ["Vancouver", "Victoria"]],
  ["alberta", ["Calgary", "Edmonton"]],
  ["bavaria", ["Munich", "Nuremberg", "Augsburg"]],
]);

const SUGGEST_CACHE = new Map();
const SUGGEST_TTL_MS = 60_000;
let nominatimCooldownUntil = 0;

async function resolveUsZip(zip) {
  try {
    const res = await fetch(`https://api.zippopotam.us/us/${encodeURIComponent(zip)}`, {
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const place = Array.isArray(data?.places) ? data.places[0] : null;
    const lat = Number(place?.latitude);
    const lon = Number(place?.longitude);
    if (!place || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const city = String(place["place name"] || "").trim();
    const state = String(place.state || "").trim();
    const country = String(data.country || "United States").trim();
    const label = formatPlaceLabel([`${zip} (${city || state})`, state, country]);
    return { zip, city, state, country, lat, lon, label };
  } catch {
    return null;
  }
}

function isHugeBbox(bbox) {
  if (!Array.isArray(bbox) || bbox.length !== 4) return false;
  const latSpan = Math.abs(Number(bbox[1]) - Number(bbox[0]));
  const lonSpan = Math.abs(Number(bbox[3]) - Number(bbox[2]));
  return latSpan > 1.8 || lonSpan > 2.2;
}

function getBroadHubsFor(resolved, rawAreaName) {
  const keys = [
    String(rawAreaName || "").trim().toLowerCase(),
    normalizeAreaInput(rawAreaName).toLowerCase(),
    String(resolved?.name || "").trim().toLowerCase(),
    String(resolved?.country || "").trim().toLowerCase(),
    String(resolved?.state || "").trim().toLowerCase(),
  ];
  // Only match state/country hubs when the resolved area is actually broad/huge (don't hijack "New York City" or "Georgia" city).
  const isStateOrCountry =
    isBroadPlaceType(resolved?.placeType) || isHugeBbox(resolved?.bbox);
  if (!isStateOrCountry) {
    // Handle exact bare alias like "usa", "uk", "tx" when geocoder returned something ambiguous
    const rawKey = keys[1];
    if (["united states", "canada", "united kingdom", "germany", "france", "spain", "italy", "japan", "australia", "brazil", "mexico", "nigeria", "india", "kenya", "south africa", "united arab emirates"].includes(rawKey)) {
      return BROAD_AREA_HUBS.get(rawKey) || null;
    }
    return null;
  }
  for (const key of keys) {
    if (!key) continue;
    // Skip country key when user actually asked for a specific state inside that country
    if (resolved?.placeType !== "country" && key === String(resolved?.country || "").trim().toLowerCase()) {
      continue;
    }
    if (BROAD_AREA_HUBS.has(key)) return BROAD_AREA_HUBS.get(key);
  }
  return null;
}

function makeFocusedBbox(lat, lon, halfDeg = 0.14) {
  const safeLat = Number(lat);
  const safeLon = Number(lon);
  if (!Number.isFinite(safeLat) || !Number.isFinite(safeLon)) return null;
  const lonScale = Math.max(0.35, Math.cos((safeLat * Math.PI) / 180));
  const dLon = halfDeg / lonScale;
  return {
    south: Math.max(-85, safeLat - halfDeg),
    north: Math.min(85, safeLat + halfDeg),
    west: Math.max(-180, safeLon - dLon),
    east: Math.min(180, safeLon + dLon),
  };
}

export async function suggestAreas(queryText) {
  const cleaned = String(queryText || "").trim();
  if (cleaned.length < 2) return [];
  const cacheKey = cleaned.toLowerCase();
  const cached = SUGGEST_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.ts < SUGGEST_TTL_MS) return cached.items;

  const canonical = normalizeAreaInput(cleaned);
  const isUsZip = /^\d{5}$/.test(canonical);
  const headers = {
    "User-Agent": settings.userAgent,
    Accept: "application/json",
    "Accept-Language": "en",
  };
  let items = [];

  // 1) US 5-digit ZIP codes: instant keyless zippopotam.us lookup
  if (isUsZip) {
    const z = await resolveUsZip(canonical);
    if (z) {
      items.push({ label: z.label, value: z.label, type: "postcode", country: z.country });
    }
  }

  // 2) Photon excels at real-time prefix typeahead ("brook" -> "Brooklyn, New York")
  if (!isUsZip) {
    try {
      const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(canonical)}&limit=6&lang=en`;
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(3200) });
      if (res.ok) {
        const data = await res.json();
        const seen = new Set();
        for (const f of Array.isArray(data?.features) ? data.features : []) {
          const p = f?.properties || {};
          const label = formatPlaceLabel([
            p.name,
            p.city && p.city !== p.name ? p.city : "",
            p.state,
            p.country,
          ]);
          if (!label || seen.has(label.toLowerCase())) continue;
          seen.add(label.toLowerCase());
          items.push({
            label,
            value: label,
            type: p.osm_value || p.type || "place",
            country: p.country || "",
          });
          if (items.length >= 6) break;
        }
      }
    } catch {
      // Fall back to Nominatim
    }
  }

  // 3) Nominatim fallback when not in rate-limit cooldown
  if (items.length === 0 && Date.now() >= nominatimCooldownUntil) {
    try {
      const url = isUsZip
        ? `https://nominatim.openstreetmap.org/search?postalcode=${encodeURIComponent(canonical)}&countrycodes=us&format=json&addressdetails=1&accept-language=en&limit=5`
        : `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(canonical)}&format=json&addressdetails=1&accept-language=en&limit=6`;
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(3000) });
      if (res.status === 403 || res.status === 429 || res.status === 629) {
        nominatimCooldownUntil = Date.now() + 5 * 60_000;
      } else if (res.ok) {
        const data = await res.json();
        const seen = new Set();
        for (const row of Array.isArray(data) ? data : []) {
          const addr = row.address || {};
          const placeType = String(row.addresstype || row.type || "").toLowerCase();
          const name =
            addr.borough ||
            addr.city ||
            addr.town ||
            addr.village ||
            addr.state ||
            addr.country ||
            row.name ||
            canonical;
          const label =
            placeType === "country"
              ? formatPlaceLabel([addr.country || row.name || name])
              : formatPlaceLabel([
                  isUsZip ? `${canonical} (${addr.suburb || addr.borough || addr.city || addr.town || name})` : (addr.borough || addr.city || addr.town || addr.village || row.name || name),
                  addr.state || addr.region,
                  addr.country,
                ]);
          if (!label || seen.has(label.toLowerCase())) continue;
          seen.add(label.toLowerCase());
          items.push({
            label,
            value: label,
            type: placeType || "place",
            country: addr.country || "",
          });
          if (items.length >= 6) break;
        }
      }
    } catch {
      // Ignore autocomplete errors
    }
  }

  if (SUGGEST_CACHE.size > 150) SUGGEST_CACHE.clear();
  SUGGEST_CACHE.set(cacheKey, { ts: Date.now(), items });
  return items;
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

  // 0) Fast US 5-digit ZIP code lookup (handles both "10001" and "10001 (New York City), New York, United States")
  const zipMatch = canonical.match(/^(\d{5})\b/);
  if (zipMatch) {
    const z = await resolveUsZip(zipMatch[1]);
    if (z) {
      const box = makeFocusedBbox(z.lat, z.lon, 0.035);
      if (box) {
        return {
          type: "bbox",
          ...box,
          placeType: "postcode",
          name: z.city || z.zip,
          city: z.city,
          state: z.state,
          country: z.country,
          centerLat: z.lat,
          centerLon: z.lon,
          searchRadiusMiles: null,
          searchAreaLabel: z.label,
        };
      }
    }
  }

  // 1) Try Nominatim first (skipped briefly when rate-limited/629) — best administrative relations.
  if (Date.now() >= nominatimCooldownUntil) {
  try {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(canonical)}&format=json&addressdetails=1&accept-language=en&limit=5`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(3500) });
    if (res.status === 403 || res.status === 429 || res.status === 629) {
      nominatimCooldownUntil = Date.now() + 5 * 60_000;
    } else if (res.ok) {
      const data = await res.json();
      const rows = Array.isArray(data) ? data : [];
      const rankRow = (r) => {
        const cls = String(r?.class || "");
        const type = String(r?.addresstype || r?.type || "").toLowerCase();
        let score = Number(r?.importance || 0) * 10;
        if (cls === "boundary" && type === "administrative") score += 4;
        if (["city", "town", "borough", "suburb", "state", "country", "municipality", "postcode"].includes(type)) score += 3;
        if (r?.osm_type === "relation") score += 2;
        if (type === "waterway" || type === "railway" || cls === "highway") score -= 8;
        return score;
      };
      const first = rows.sort((a, b) => rankRow(b) - rankRow(a))[0] || null;
      if (first) {
        const addr = first.address || {};
        const placeType = String(first.addresstype || first.type || "").toLowerCase();
        const broad = isBroadPlaceType(placeType);
        const borough = addr.borough || (placeType === "borough" || placeType === "suburb" ? first.name : "");
        const city = broad
          ? ""
          : borough || addr.city || addr.town || addr.village || addr.municipality || first.name || canonical;
        const state = placeType === "country" ? "" : addr.state || addr.region || (placeType === "state" ? first.name || canonical : "");
        const country = addr.country || (placeType === "country" ? first.name || canonical : "");
        const label =
          placeType === "country"
            ? formatPlaceLabel([country || first.name || canonical])
            : broad
            ? formatPlaceLabel([state || first.name || canonical, country])
            : formatPlaceLabel([city, borough && addr.city && borough !== addr.city ? addr.city : "", state, country]);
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

    const rawName = resolved?.name || normalizeAreaInput(query.area_name);
    const primaryName = rawName.split(",")[0].trim() || rawName;
    const escaped = escapeOverpassRegex(primaryName);
    const origEscaped = escapeOverpassRegex((resolved?.original || query.area_name).split(",")[0].trim());
    const areaMatchers =
      `area["name"~"^${escaped}$",i]["boundary"="administrative"];` +
      `area["short_name"~"^${origEscaped}$",i]["boundary"="administrative"];`;
    return (
      `[out:json][timeout:${timeoutSec}];` +
      `(${areaMatchers})->.searchArea;` +
      `(${makeClauses("(area.searchArea)")});out center ${query.limit};`
    );
  }

  async fetchOverpassOnce(url, ql, timeoutMs) {
    let host = url;
    try {
      host = new URL(url).host;
    } catch {
      // leave as url
    }
    const headers = {
      "User-Agent": settings.userAgent,
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    };
    const body = new URLSearchParams({ data: ql }).toString();
    let response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new Error(`${host}: connection failed (${err?.name || "Error"})`);
    }
    if (BUSY_STATUSES.has(response.status) || response.status >= 500) {
      throw new Error(`${host}: busy or failing (HTTP ${response.status})`);
    }
    if (response.status >= 400) {
      if (response.status === 403 || response.status === 406) {
        throw new Error(`${host}: rejected request (HTTP ${response.status})`);
      }
      throw new SourceError(`Overpass rejected the query (HTTP ${response.status})`);
    }
    const text = await response.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      const msg = extractOverpassError(text);
      throw new Error(`${host}: ${msg}`);
    }
    if (payload?.remark && (!Array.isArray(payload.elements) || payload.elements.length === 0)) {
      throw new Error(`${host}: ${String(payload.remark).slice(0, 140)}`);
    }
    return payload;
  }

  async fetchOverpassFast(ql, timeoutMs = 11000) {
    const urls = endpoints();
    const failures = [];
    // Race the top 2 mirrors in parallel so one slow/504 mirror never stalls the user.
    const primary = urls.slice(0, 2);
    try {
      return await Promise.any(primary.map((url) => this.fetchOverpassOnce(url, ql, timeoutMs)));
    } catch (aggErr) {
      const errs = Array.isArray(aggErr?.errors) ? aggErr.errors : [aggErr];
      for (const e of errs) {
        if (e instanceof SourceError) throw e;
        failures.push(e?.message || String(e));
      }
    }
    // Quick fallback to remaining mirrors
    const secondary = urls.slice(2);
    if (secondary.length > 0) {
      try {
        return await Promise.any(
          secondary.map((url) => this.fetchOverpassOnce(url, ql, Math.max(8000, timeoutMs - 2000)))
        );
      } catch (aggErr) {
        const errs = Array.isArray(aggErr?.errors) ? aggErr.errors : [aggErr];
        for (const e of errs) failures.push(e?.message || String(e));
      }
    }
    throw new SourceError(`All Overpass servers failed: ${failures.join("; ")}`, true);
  }

  async searchWithMeta(query, { allowHubFanout = true } = {}) {
    this.validate(query);
    const resolved = await resolveArea(query.area_name);

    // 1) Broad countries & large states: fan out across real major cities inside that area
    //    so results arrive in seconds with wide geographic coverage instead of stalling.
    if (allowHubFanout) {
      const hubs = getBroadHubsFor(resolved, query.area_name);
      if (hubs && hubs.length > 0) {
        const perHub = Math.max(5, Math.ceil(query.limit / hubs.length) + 2);
        const hubResults = await Promise.allSettled(
          hubs.map((hub) =>
            this.searchWithMeta(
              { category: query.category, area_name: hub, limit: perHub },
              { allowHubFanout: false }
            )
          )
        );
        const buckets = hubResults
          .filter((item) => item.status === "fulfilled" && Array.isArray(item.value?.records) && item.value.records.length > 0)
          .map((item) => item.value.records);
        const deduped = [];
        const seenIds = new Set();
        let idx = 0;
        let added = true;
        while (added && deduped.length < query.limit) {
          added = false;
          for (const bucket of buckets) {
            if (idx >= bucket.length) continue;
            added = true;
            const rec = bucket[idx];
            if (seenIds.has(rec.source_id)) continue;
            seenIds.add(rec.source_id);
            deduped.push({ ...rec, distance_miles: null });
            if (deduped.length >= query.limit) break;
          }
          idx += 1;
        }
        if (deduped.length > 0) {
          return {
            records: deduped,
            meta: {
              resolved_area_name: resolved?.searchAreaLabel || resolved?.name || query.area_name,
              search_radius_miles: null,
              search_area_label: resolved?.searchAreaLabel || resolved?.name || query.area_name,
              search_distance_origin: null,
              search_center_lat: resolved?.centerLat ?? null,
              search_center_lon: resolved?.centerLon ?? null,
            },
          };
        }
      }
    }

    // 2) For any remaining huge bbox/country/state not in BROAD_AREA_HUBS, query a fast
    //    focused bbox around the resolved center rather than scanning an entire country.
    const isHuge = isBroadPlaceType(resolved?.placeType) || isHugeBbox(resolved?.bbox);
    const hasCenter =
      Number.isFinite(resolved?.centerLat) && Number.isFinite(resolved?.centerLon);

    let effectiveResolved = resolved;
    if (isHuge && hasCenter) {
      const box = makeFocusedBbox(resolved.centerLat, resolved.centerLon, 0.16);
      if (box) {
        effectiveResolved = { ...resolved, type: "bbox", ...box };
      }
    }

    let payload = null;
    let lastError = null;
    const ql = this.buildQuery(query, effectiveResolved);
    try {
      payload = await this.fetchOverpassFast(ql, isHuge ? 10000 : 12000);
    } catch (err) {
      lastError = err;
    }

    let records = payload ? parseElements(payload, query.category, resolved) : [];

    // 3) Smart fast fallback: if a relation/name query failed or returned nothing, retry a
    //    focused bbox around the geocoded center (widening gently if needed).
    if (records.length === 0 && hasCenter) {
      const radii = isHuge ? [0.35, 0.7] : [0.09, 0.22];
      for (const halfDeg of radii) {
        const box = makeFocusedBbox(resolved.centerLat, resolved.centerLon, halfDeg);
        if (!box) continue;
        try {
          const fallbackQl = this.buildQuery(query, { ...resolved, type: "bbox", ...box });
          const fbPayload = await this.fetchOverpassFast(fallbackQl, 10000);
          records = parseElements(fbPayload, query.category, resolved);
          if (records.length > 0) {
            lastError = null;
            break;
          }
        } catch (err) {
          lastError = err;
        }
      }
    }

    if (records.length === 0 && lastError) {
      throw lastError;
    }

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
      records: records.slice(0, query.limit),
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

  async search(query) {
    const { records } = await this.searchWithMeta(query);
    return records;
  }
}
