// Shared keyless Web Mercator tile utilities & LRU image cache for crisp street-level
// cartography inside both the 2D Vintage Atlas and 3D Antique Brass Globe.
// Uses CARTO Voyager public raster tiles (CORS enabled, HTTPS, zero API keys required).

import * as THREE from "three";

const SUBDOMAINS = ["a", "b", "c", "d"];
const MAX_CACHE = 220;

export function lonToTileX(lon, z) {
  return ((lon + 180) / 360) * Math.pow(2, z);
}

export function latToTileY(lat, z) {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const rad = (clamped * Math.PI) / 180;
  return (
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
    Math.pow(2, z)
  );
}

export function tileXToLon(x, z) {
  return (x / Math.pow(2, z)) * 360 - 180;
}

export function tileYToLat(y, z) {
  const n = Math.PI - (2 * Math.PI * y) / Math.pow(2, z);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

export function mercatorYNorm(lat) {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const rad = (clamped * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

export function tileUrl(z, x, y) {
  const n = Math.pow(2, z);
  const wx = ((x % n) + n) % n;
  const sub = SUBDOMAINS[Math.abs(wx + y) % SUBDOMAINS.length];
  return `https://${sub}.basemaps.cartocdn.com/rastertiles/voyager/${z}/${wx}/${y}.png`;
}

// LRU tile image cache (deduplicates concurrent requests)
const tileCache = new Map();
const inFlight = new Map();

export function getCachedTile(z, x, y) {
  const n = Math.pow(2, z);
  if (y < 0 || y >= n) return null;
  const wx = ((x % n) + n) % n;
  const key = `${z}/${wx}/${y}`;
  const hit = tileCache.get(key);
  if (hit) {
    // Refresh recency
    tileCache.delete(key);
    tileCache.set(key, hit);
    return hit;
  }
  return null;
}

export function loadTileImage(z, x, y) {
  const n = Math.pow(2, z);
  if (y < 0 || y >= n || z < 0 || z > 18) return Promise.resolve(null);
  const wx = ((x % n) + n) % n;
  const key = `${z}/${wx}/${y}`;

  const cached = getCachedTile(z, wx, y);
  if (cached) return Promise.resolve(cached);

  const pending = inFlight.get(key);
  if (pending) return pending;

  const promise = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      inFlight.delete(key);
      if (tileCache.size >= MAX_CACHE) {
        const oldestKey = tileCache.keys().next().value;
        tileCache.delete(oldestKey);
      }
      tileCache.set(key, img);
      resolve(img);
    };
    img.onerror = () => {
      inFlight.delete(key);
      resolve(null);
    };
    img.src = tileUrl(z, wx, y);
  });

  inFlight.set(key, promise);
  return promise;
}

export const VINTAGE_FILTER = "sepia(0.42) contrast(1.06) brightness(0.92) saturate(0.84)";
export const CRISP_FILTER = "none";

// Choose ideal Web Mercator zoom for a 3D globe tile patch given camera altitude above surface
export function zoomForGlobeSpan(spanDeg, distAboveSurface) {
  if (Number.isFinite(distAboveSurface)) {
    if (distAboveSurface <= 0.055) return 14;
    if (distAboveSurface <= 0.11) return 13;
    if (distAboveSurface <= 0.22) return 11;
    if (distAboveSurface <= 0.45) return 9;
    if (distAboveSurface <= 0.9) return 7;
    return 5;
  }
  if (spanDeg <= 0.08) return 13;
  if (spanDeg <= 0.25) return 12;
  if (spanDeg <= 0.8) return 10;
  if (spanDeg <= 3.0) return 8;
  if (spanDeg <= 9.0) return 6;
  return 5;
}

// Fetch & stitch a (2*half+1)^2 square tile patch centered on (lat, lon) with soft feathered edges
export async function buildGlobeTilePatch({ lat, lon, z, radiusTiles = 2, mapStyle = "vintage" }) {
  const safeZ = Math.max(4, Math.min(15, Math.round(z)));
  const n = Math.pow(2, safeZ);
  const cx = Math.floor(lonToTileX(lon, safeZ));
  const cy = Math.floor(latToTileY(lat, safeZ));

  const txMin = cx - radiusTiles;
  const txMax = cx + radiusTiles;
  const tyMin = Math.max(0, cy - radiusTiles);
  const tyMax = Math.min(n - 1, cy + radiusTiles);

  const cols = txMax - txMin + 1;
  const rows = tyMax - tyMin + 1;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = cols * size;
  canvas.height = rows * size;
  const ctx = canvas.getContext("2d");

  const jobs = [];
  for (let ty = tyMin; ty <= tyMax; ty++) {
    for (let tx = txMin; tx <= txMax; tx++) {
      jobs.push(
        loadTileImage(safeZ, tx, ty).then((img) => ({
          img,
          dx: (tx - txMin) * size,
          dy: (ty - tyMin) * size,
        }))
      );
    }
  }

  const results = await Promise.all(jobs);
  let loaded = 0;

  ctx.save();
  if (mapStyle === "vintage") {
    ctx.filter = VINTAGE_FILTER;
  }
  for (const r of results) {
    if (r.img) {
      ctx.drawImage(r.img, r.dx, r.dy, size, size);
      loaded += 1;
    }
  }
  ctx.restore();

  if (loaded === 0) return null;

  // Softly tint vintage parchment highlight & gently feather the outer edges so the patch blends into the brass globe
  if (mapStyle === "vintage") {
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = "rgba(180, 145, 86, 0.08)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  }

  ctx.save();
  ctx.globalCompositeOperation = "destination-in";
  const w = canvas.width;
  const h = canvas.height;
  const feather = Math.min(w, h) * 0.14;
  // Horizontal edge fade
  const hGrad = ctx.createLinearGradient(0, 0, w, 0);
  hGrad.addColorStop(0, "rgba(0,0,0,0)");
  hGrad.addColorStop(feather / w, "rgba(0,0,0,1)");
  hGrad.addColorStop(1 - feather / w, "rgba(0,0,0,1)");
  hGrad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = hGrad;
  ctx.fillRect(0, 0, w, h);

  // Vertical edge fade
  const vGrad = ctx.createLinearGradient(0, 0, 0, h);
  vGrad.addColorStop(0, "rgba(0,0,0,0)");
  vGrad.addColorStop(feather / h, "rgba(0,0,0,1)");
  vGrad.addColorStop(1 - feather / h, "rgba(0,0,0,1)");
  vGrad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();

  return {
    canvas,
    lonW: tileXToLon(txMin, safeZ),
    lonE: tileXToLon(txMax + 1, safeZ),
    latN: tileYToLat(tyMin, safeZ),
    latS: tileYToLat(tyMax + 1, safeZ),
    z: safeZ,
    centerLat: lat,
    centerLon: lon,
    key: `${safeZ}:${txMin}:${tyMin}:${txMax}:${tyMax}:${mapStyle}`,
  };
}

// Build exact Web-Mercator-UV curved spherical geometry matching latLonToVec3 on the 3D globe
export function createSphericalPatchGeometry(
  lonW,
  lonE,
  latS,
  latN,
  radius,
  latLonToVec3Fn,
  segs = 24
) {
  const geo = new THREE.BufferGeometry();
  const positions = [];
  const uvs = [];
  const indices = [];

  const yN = mercatorYNorm(latN);
  const yS = mercatorYNorm(latS);
  const ySpan = yS - yN || 1e-6;
  const lonSpan = lonE - lonW || 1e-6;
  const pt = new THREE.Vector3();

  for (let iy = 0; iy <= segs; iy++) {
    const vLin = iy / segs;
    const lat = latN + (latS - latN) * vLin;
    const vMerc = 1 - (mercatorYNorm(lat) - yN) / ySpan;

    for (let ix = 0; ix <= segs; ix++) {
      const u = ix / segs;
      const lon = lonW + lonSpan * u;
      latLonToVec3Fn(lat, lon, radius, pt);
      positions.push(pt.x, pt.y, pt.z);
      uvs.push(u, vMerc);
    }
  }

  for (let iy = 0; iy < segs; iy++) {
    for (let ix = 0; ix < segs; ix++) {
      const a = iy * (segs + 1) + ix;
      const b = a + 1;
      const c = (iy + 1) * (segs + 1) + ix;
      const d = c + 1;
      // Front-facing outward winding matching Three.js SphereGeometry
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
