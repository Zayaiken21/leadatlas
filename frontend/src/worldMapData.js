// Fast two-tier 1900s antique cartographic artwork rendered from bundled Natural Earth
// and US Census TopoJSON boundaries (zero API keys, zero external tile servers).
//
// Tier 1 (instant, <25ms): countries-110m.json at 1024×512 so the globe & pins render immediately.
// Tier 2 (lazy background upgrade): dynamic import() of countries-50m.json + states-10m.json at 2048×1024.

import { feature, mesh } from "topojson-client";
import worldAtlasFast from "world-atlas/countries-110m.json";

export const TEX_W = 2048;
export const TEX_H = 1024;

export function lonToX(lon, w = TEX_W) {
  return ((lon + 180) / 360) * w;
}

export function latToY(lat, h = TEX_H) {
  return ((90 - lat) / 180) * h;
}

function traceRing(ctx, ring, w, h, breakOnJump = false) {
  if (!Array.isArray(ring) || ring.length < 2) return;
  let prevLon = ring[0][0];
  let started = false;
  for (let i = 0; i < ring.length; i++) {
    const lon = ring[i][0];
    const lat = ring[i][1];
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    const x = lonToX(lon, w);
    const y = latToY(lat, h);
    if (!started || (breakOnJump && Math.abs(lon - prevLon) > 180)) {
      ctx.moveTo(x, y);
      started = true;
    } else if (Math.abs(lon - prevLon) > 180) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
    prevLon = lon;
  }
}

function traceGeometry(ctx, geom, w, h, breakOnJump = false) {
  if (!geom) return;
  if (geom.type === "Polygon") {
    for (const ring of geom.coordinates) {
      traceRing(ctx, ring, w, h, breakOnJump);
      if (!breakOnJump) ctx.closePath();
    }
  } else if (geom.type === "MultiPolygon") {
    for (const poly of geom.coordinates) {
      for (const ring of poly) {
        traceRing(ctx, ring, w, h, breakOnJump);
        if (!breakOnJump) ctx.closePath();
      }
    }
  } else if (geom.type === "LineString") {
    traceRing(ctx, geom.coordinates, w, h, true);
  } else if (geom.type === "MultiLineString") {
    for (const line of geom.coordinates) {
      traceRing(ctx, line, w, h, true);
    }
  }
}

function traceCollection(ctx, collection, w, h, breakOnJump = false) {
  if (!collection?.features) return;
  for (const f of collection.features) {
    traceGeometry(ctx, f.geometry, w, h, breakOnJump);
  }
}

function drawCompassRose(ctx, cx, cy, radius) {
  ctx.save();
  ctx.translate(cx, cy);

  ctx.strokeStyle = "rgba(214, 185, 128, 0.14)";
  ctx.lineWidth = Math.max(0.6, radius * 0.025);
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    ctx.moveTo(Math.cos(a) * radius * 0.4, Math.sin(a) * radius * 0.4);
    ctx.lineTo(Math.cos(a) * radius * 5.2, Math.sin(a) * radius * 5.2);
  }
  ctx.stroke();

  ctx.strokeStyle = "rgba(229, 200, 140, 0.42)";
  ctx.lineWidth = Math.max(0.8, radius * 0.04);
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = Math.max(0.5, radius * 0.024);
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.82, 0, Math.PI * 2);
  ctx.stroke();

  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    const len = i % 2 === 0 ? radius * 1.16 : radius * 0.82;
    const halfW = i % 2 === 0 ? radius * 0.17 : radius * 0.12;
    const perp = a + Math.PI / 2;

    ctx.fillStyle = i === 0 ? "rgba(185, 58, 42, 0.85)" : "rgba(235, 210, 155, 0.72)";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
    ctx.lineTo(Math.cos(perp) * halfW, Math.sin(perp) * halfW);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = i === 0 ? "rgba(120, 30, 20, 0.85)" : "rgba(130, 100, 56, 0.78)";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
    ctx.lineTo(-Math.cos(perp) * halfW, -Math.sin(perp) * halfW);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = "#d8b468";
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.12, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = `700 ${Math.round(radius * 0.34)}px Georgia, "Times New Roman", serif`;
  ctx.fillStyle = "rgba(242, 222, 178, 0.75)";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("N", 0, -radius * 1.38);
  ctx.fillText("S", 0, radius * 1.38);
  ctx.fillText("E", radius * 1.38, 0);
  ctx.fillText("W", -radius * 1.38, 0);

  ctx.restore();
}

const OCEAN_LABELS = [
  ["ATLANTIC OCEAN", 24, -40, 16, -12],
  ["PACIFIC OCEAN", 8, -142, 18, 0],
  ["INDIAN OCEAN", -22, 78, 15, -6],
  ["SOUTHERN OCEAN", -58, 22, 12, 0],
  ["ARCTIC OCEAN", 78, 18, 11, 0],
];

const LAND_LABELS = [
  ["NORTH AMERICA", 47, -104, 15, 0.56],
  ["SOUTH AMERICA", -14, -59, 14, 0.54],
  ["EUROPE", 52, 16, 13, 0.54],
  ["AFRICA", 8, 20, 16, 0.56],
  ["ASIA", 50, 88, 18, 0.54],
  ["AUSTRALIA", -25, 134, 13, 0.54],
  ["UNITED STATES", 39, -98, 11, 0.62],
  ["CANADA", 58, -108, 11, 0.5],
  ["BRAZIL", -9, -52, 10, 0.48],
  ["NIGERIA", 9.2, 8.2, 8, 0.66],
  ["UNITED KINGDOM", 54, -2.5, 7, 0.58],
  ["NEW YORK", 40.7, -74.0, 8, 0.72],
  ["LONDON", 51.5, -0.1, 8, 0.66],
  ["LAGOS", 6.5, 3.4, 7, 0.68],
  ["TORONTO", 43.7, -79.4, 7, 0.58],
  ["MIAMI", 25.8, -80.2, 7, 0.58],
  ["LOS ANGELES", 34.0, -118.2, 7, 0.58],
  ["TOKYO", 35.7, 139.7, 8, 0.64],
  ["SYDNEY", -33.9, 151.2, 7, 0.58],
];

const ANCHOR_CITIES = new Set([
  "NEW YORK",
  "LONDON",
  "LAGOS",
  "TORONTO",
  "MIAMI",
  "LOS ANGELES",
  "TOKYO",
  "SYDNEY",
]);

function paintColorAtlas(width, height, countries, countryBorders, usStates, usStateBorders) {
  const s = width / TEX_W;
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = width;
  colorCanvas.height = height;
  const ctx = colorCanvas.getContext("2d");

  const oceanGrad = ctx.createLinearGradient(0, 0, 0, height);
  oceanGrad.addColorStop(0.0, "#122c44");
  oceanGrad.addColorStop(0.2, "#143652");
  oceanGrad.addColorStop(0.5, "#1a4566");
  oceanGrad.addColorStop(0.8, "#143652");
  oceanGrad.addColorStop(1.0, "#10283d");
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = "rgba(219, 191, 134, 0.16)";
  ctx.lineWidth = Math.max(0.5, 0.9 * s);
  ctx.beginPath();
  for (let lon = -180; lon <= 180; lon += 15) {
    const x = lonToX(lon, width);
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    const y = latToY(lat, height);
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();

  ctx.save();
  ctx.setLineDash([7 * s, 6 * s]);
  ctx.strokeStyle = "rgba(229, 198, 138, 0.3)";
  ctx.lineWidth = Math.max(0.6, 1.0 * s);
  for (const lat of [-23.4, 23.4]) {
    const y = latToY(lat, height);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = "rgba(232, 199, 128, 0.42)";
  ctx.lineWidth = Math.max(0.8, 1.3 * s);
  ctx.beginPath();
  ctx.moveTo(0, latToY(0, height));
  ctx.lineTo(width, latToY(0, height));
  ctx.stroke();
  ctx.restore();

  drawCompassRose(ctx, lonToX(-35, width), latToY(16, height), 34 * s);
  drawCompassRose(ctx, lonToX(-142, width), latToY(-14, height), 32 * s);

  // Subtle concentric coastal ocean ripples
  ctx.save();
  ctx.beginPath();
  traceCollection(ctx, countries, width, height, false);
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(182, 214, 224, 0.14)";
  ctx.lineWidth = 14 * s;
  ctx.stroke();
  ctx.strokeStyle = "rgba(18, 49, 75, 0.72)";
  ctx.lineWidth = 9 * s;
  ctx.stroke();
  ctx.strokeStyle = "rgba(204, 224, 228, 0.28)";
  ctx.lineWidth = 4.5 * s;
  ctx.stroke();
  ctx.restore();

  // Warm aged parchment continents
  const landGrad = ctx.createLinearGradient(0, 0, 0, height);
  landGrad.addColorStop(0.0, "#dcd3be");
  landGrad.addColorStop(0.14, "#d8c6a1");
  landGrad.addColorStop(0.36, "#e6d4b0");
  landGrad.addColorStop(0.55, "#dfc89a");
  landGrad.addColorStop(0.75, "#e2cfa6");
  landGrad.addColorStop(0.88, "#d4c39e");
  landGrad.addColorStop(1.0, "#dfd7c3");

  ctx.beginPath();
  traceCollection(ctx, countries, width, height, false);
  ctx.fillStyle = landGrad;
  ctx.fill("evenodd");

  // Clipped antique parchment wash + inner shoreline shading + optional US states
  ctx.save();
  ctx.beginPath();
  traceCollection(ctx, countries, width, height, false);
  ctx.clip("evenodd");

  let seed = 1904;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const blotCount = s >= 0.9 ? 260 : 110;
  for (let i = 0; i < blotCount; i++) {
    const x = rand() * width;
    const y = rand() * height;
    const r = (22 + rand() * 56) * s;
    ctx.fillStyle =
      rand() > 0.45 ? "rgba(128, 94, 48, 0.048)" : "rgba(255, 248, 226, 0.068)";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.beginPath();
  traceCollection(ctx, countries, width, height, true);
  ctx.strokeStyle = "rgba(122, 86, 44, 0.34)";
  ctx.lineWidth = 5.5 * s;
  ctx.lineJoin = "round";
  ctx.stroke();

  if (usStates) {
    ctx.beginPath();
    traceCollection(ctx, usStates, width, height, false);
    ctx.fillStyle = "rgba(234, 212, 168, 0.52)";
    ctx.fill("evenodd");
  }

  ctx.restore();

  // Country borders (sepia dashed)
  ctx.save();
  ctx.setLineDash([4 * s, 3 * s]);
  ctx.beginPath();
  traceGeometry(ctx, countryBorders, width, height, true);
  ctx.strokeStyle = "rgba(96, 67, 36, 0.62)";
  ctx.lineWidth = Math.max(0.65, 1.0 * s);
  ctx.lineJoin = "round";
  ctx.stroke();
  ctx.restore();

  if (usStateBorders) {
    ctx.beginPath();
    traceGeometry(ctx, usStateBorders, width, height, true);
    ctx.strokeStyle = "rgba(115, 82, 46, 0.52)";
    ctx.lineWidth = Math.max(0.55, 0.85 * s);
    ctx.lineJoin = "round";
    ctx.stroke();
  }

  // Inked dark-sepia coastlines
  ctx.beginPath();
  traceCollection(ctx, countries, width, height, true);
  ctx.strokeStyle = "#332214";
  ctx.lineWidth = Math.max(0.75, 1.2 * s);
  ctx.lineJoin = "round";
  ctx.stroke();

  // Serif ocean labels
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const [text, lat, lon, size, rot] of OCEAN_LABELS) {
    ctx.save();
    ctx.translate(lonToX(lon, width), latToY(lat, height));
    ctx.rotate((rot * Math.PI) / 180);
    ctx.font = `italic 500 ${Math.max(8, Math.round(size * s))}px Georgia, "Times New Roman", serif`;
    ctx.fillStyle = "rgba(229, 206, 158, 0.34)";
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  // Continent, country, and anchor city serif labels
  for (const [text, lat, lon, size, alpha] of LAND_LABELS) {
    const x = lonToX(lon, width);
    const y = latToY(lat, height);
    ctx.font = `700 ${Math.max(6, Math.round(size * s))}px Georgia, "Times New Roman", serif`;
    ctx.fillStyle = `rgba(255, 246, 224, ${alpha * 0.65})`;
    ctx.fillText(text, x + 0.7 * s, y + 0.7 * s);
    ctx.fillStyle = `rgba(54, 34, 16, ${alpha})`;
    ctx.fillText(text, x, y);
  }

  for (const [name, lat, lon] of LAND_LABELS) {
    if (!ANCHOR_CITIES.has(name)) continue;
    ctx.fillStyle = "rgba(68, 42, 18, 0.72)";
    ctx.beginPath();
    ctx.arc(lonToX(lon, width), latToY(lat, height), Math.max(1.4, 2.1 * s), 0, Math.PI * 2);
    ctx.fill();
  }

  return colorCanvas;
}

let cachedBase = null;
let cachedHdColor = null;
let hdPromise = null;

// Tier 1: Fast synchronous 1024×512 suite using already-bundled countries-110m (~20ms total)
export function createBaseEarthTextures() {
  if (cachedBase) return cachedBase;

  const countries = feature(worldAtlasFast, worldAtlasFast.objects.countries);
  const countryBorders = mesh(
    worldAtlasFast,
    worldAtlasFast.objects.countries,
    (a, b) => a !== b
  );

  const colorCanvas = paintColorAtlas(1024, 512, countries, countryBorders, null, null);

  // Fast 512×256 roughness & bump maps (smoothly interpolated on GPU, near-zero main-thread cost)
  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = 512;
  roughCanvas.height = 256;
  const rctx = roughCanvas.getContext("2d");
  rctx.fillStyle = "#565656";
  rctx.fillRect(0, 0, 512, 256);
  rctx.beginPath();
  traceCollection(rctx, countries, 512, 256, false);
  rctx.fillStyle = "#dfdfdf";
  rctx.fill("evenodd");

  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = 512;
  bumpCanvas.height = 256;
  const bctx = bumpCanvas.getContext("2d");
  bctx.fillStyle = "#1a1a1a";
  bctx.fillRect(0, 0, 512, 256);
  bctx.beginPath();
  traceCollection(bctx, countries, 512, 256, false);
  bctx.fillStyle = "#8a8a8a";
  bctx.fill("evenodd");

  // Lightweight ivory cloud wisps
  const cloudCanvas = document.createElement("canvas");
  cloudCanvas.width = 512;
  cloudCanvas.height = 256;
  const cctx = cloudCanvas.getContext("2d");
  cctx.clearRect(0, 0, 512, 256);
  let cseed = 1912;
  const crand = () => {
    cseed = (cseed * 16807) % 2147483647;
    return (cseed - 1) / 2147483646;
  };
  for (let i = 0; i < 60; i++) {
    const cx = crand() * 512;
    const cy = 24 + crand() * 208;
    const rx = 14 + crand() * 42;
    const ry = 4 + crand() * 9;
    const alpha = 0.035 + crand() * 0.06;
    cctx.save();
    cctx.translate(cx, cy);
    cctx.rotate((crand() - 0.5) * 0.24);
    cctx.scale(1, ry / rx);
    const g = cctx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx);
    g.addColorStop(0, `rgba(255, 246, 224, ${alpha})`);
    g.addColorStop(0.6, `rgba(244, 232, 204, ${alpha * 0.4})`);
    g.addColorStop(1, "rgba(244, 232, 204, 0)");
    cctx.fillStyle = g;
    cctx.beginPath();
    cctx.arc(0, 0, rx, 0, Math.PI * 2);
    cctx.fill();
    cctx.restore();
  }

  cachedBase = { colorCanvas, roughCanvas, bumpCanvas, cloudCanvas };
  return cachedBase;
}

// Tier 2: Async lazy-loaded 2048×1024 HD color texture with 50m coastlines + US 10m state borders
export function loadHdEarthColorCanvas() {
  if (cachedHdColor) return Promise.resolve(cachedHdColor);
  if (hdPromise) return hdPromise;

  hdPromise = Promise.all([
    import("world-atlas/countries-50m.json"),
    import("us-atlas/states-10m.json"),
  ])
    .then(([worldMod, usMod]) => {
      const worldAtlasHd = worldMod.default || worldMod;
      const usAtlas = usMod.default || usMod;
      const countries = feature(worldAtlasHd, worldAtlasHd.objects.countries);
      const countryBorders = mesh(
        worldAtlasHd,
        worldAtlasHd.objects.countries,
        (a, b) => a !== b
      );
      const usStates = feature(usAtlas, usAtlas.objects.states);
      const usStateBorders = mesh(usAtlas, usAtlas.objects.states, (a, b) => a !== b);
      cachedHdColor = paintColorAtlas(
        TEX_W,
        TEX_H,
        countries,
        countryBorders,
        usStates,
        usStateBorders
      );
      return cachedHdColor;
    })
    .catch(() => null);

  return hdPromise;
}

export function getBestColorCanvas() {
  return cachedHdColor || createBaseEarthTextures().colorCanvas;
}
