// Name normalisation, business matching and deduplication helpers.

export const LEGAL_SUFFIXES = new Set([
  "llc", "ltd", "limited", "inc", "corp", "corporation", "co", "gmbh", "sa", "sl",
  "pty", "plc", "llp", "pllc",
]);

export function normalizeName(name) {
  const decomposed = String(name || "").normalize("NFKD");
  const asciiOnly = decomposed.replace(/[\u0300-\u036f]/g, "");
  const latin = asciiOnly.toLowerCase().replace(/[^a-z0-9 ]+/g, " ");
  const tokens = latin.split(/\s+/).filter((t) => t && !LEGAL_SUFFIXES.has(t));
  if (tokens.length > 0) {
    return tokens.join(" ");
  }
  return String(name || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function findLongestMatch(a, b, alo, ahi, blo, bhi) {
  let bestI = alo;
  let bestJ = blo;
  let bestSize = 0;

  let j2len = new Map();
  for (let i = alo; i < ahi; i++) {
    const newj2len = new Map();
    const ch = a[i];
    for (let j = blo; j < bhi; j++) {
      if (b[j] === ch) {
        const k = (j2len.get(j - 1) || 0) + 1;
        newj2len.set(j, k);
        if (k > bestSize) {
          bestI = i - k + 1;
          bestJ = j - k + 1;
          bestSize = k;
        }
      }
    }
    j2len = newj2len;
  }
  return [bestI, bestJ, bestSize];
}

function countMatchingChars(a, b) {
  const queue = [[0, a.length, 0, b.length]];
  let matches = 0;
  while (queue.length > 0) {
    const [alo, ahi, blo, bhi] = queue.pop();
    const [i, j, k] = findLongestMatch(a, b, alo, ahi, blo, bhi);
    if (k > 0) {
      matches += k;
      if (alo < i && blo < j) queue.push([alo, i, blo, j]);
      if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
    }
  }
  return matches;
}

export function nameSimilarity(a, b) {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return 0.0;
  const total = na.length + nb.length;
  return total === 0 ? 1.0 : (2.0 * countMatchingChars(na, nb)) / total;
}

export function haversineM(lat1, lon1, lat2, lon2) {
  const radius = 6371000.0;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dp = p2 - p1;
  const dl = toRad(lon2 - lon1);
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * radius * Math.asin(Math.sqrt(a));
}

export function extractHost(url) {
  if (!url) return null;
  const full = url.includes("://") ? url : `https://${url}`;
  try {
    const host = new URL(full).hostname.toLowerCase();
    return host.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

export function domainMatchesName(host, businessName) {
  if (!host) return false;
  const compactHost = host.toLowerCase().replace(/[^a-z0-9]/g, "");
  const tokens = normalizeName(businessName).split(/\s+/).filter((t) => t.length >= 3);
  return tokens.some((token) => compactHost.includes(token));
}

export function isDuplicate(a, b, maxDistanceM = 150.0, minSimilarity = 0.9) {
  const hostA = extractHost(a.website);
  const hostB = extractHost(b.website);
  if (hostA && hostA === hostB) return true;
  if (nameSimilarity(a.name, b.name) < minSimilarity) return false;
  if (a.latitude == null || b.latitude == null || a.longitude == null || b.longitude == null) {
    const sameCity = Boolean(a.city) && a.city === b.city;
    return sameCity && normalizeName(a.name) === normalizeName(b.name);
  }
  const distance = haversineM(a.latitude, a.longitude, b.latitude, b.longitude);
  return distance <= maxDistanceM;
}
