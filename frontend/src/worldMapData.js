// Museum-grade 1900s antique cartographic artwork rendered from real Natural Earth (countries-110m)
// and US Census (states-10m) TopoJSON boundaries. Shared by both the 3D brass globe and 2D vintage map.

import { feature, mesh } from "topojson-client";
import worldAtlas from "world-atlas/countries-110m.json";
import usAtlas from "us-atlas/states-10m.json";

export const TEX_W = 2048;
export const TEX_H = 1024;

export function lonToX(lon) {
  return ((lon + 180) / 360) * TEX_W;
}

export function latToY(lat) {
  return ((90 - lat) / 180) * TEX_H;
}

function traceRing(ctx, ring, breakOnJump = false) {
  if (!Array.isArray(ring) || ring.length < 2) return;
  let prevLon = ring[0][0];
  let started = false;
  for (let i = 0; i < ring.length; i++) {
    const lon = ring[i][0];
    const lat = ring[i][1];
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    const x = lonToX(lon);
    const y = latToY(lat);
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

function traceGeometry(ctx, geom, breakOnJump = false) {
  if (!geom) return;
  if (geom.type === "Polygon") {
    for (const ring of geom.coordinates) {
      traceRing(ctx, ring, breakOnJump);
      if (!breakOnJump) ctx.closePath();
    }
  } else if (geom.type === "MultiPolygon") {
    for (const poly of geom.coordinates) {
      for (const ring of poly) {
        traceRing(ctx, ring, breakOnJump);
        if (!breakOnJump) ctx.closePath();
      }
    }
  } else if (geom.type === "LineString") {
    traceRing(ctx, geom.coordinates, true);
  } else if (geom.type === "MultiLineString") {
    for (const line of geom.coordinates) {
      traceRing(ctx, line, true);
    }
  }
}

function traceCollection(ctx, collection, breakOnJump = false) {
  if (!collection?.features) return;
  for (const f of collection.features) {
    traceGeometry(ctx, f.geometry, breakOnJump);
  }
}

function drawCompassRose(ctx, cx, cy, radius) {
  ctx.save();
  ctx.translate(cx, cy);

  // Subtle radiating rhumb lines across the ocean
  ctx.strokeStyle = "rgba(214, 185, 128, 0.14)";
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    ctx.moveTo(Math.cos(a) * radius * 0.4, Math.sin(a) * radius * 0.4);
    ctx.lineTo(Math.cos(a) * radius * 5.2, Math.sin(a) * radius * 5.2);
  }
  ctx.stroke();

  // Outer engraved double circle
  ctx.strokeStyle = "rgba(229, 200, 140, 0.42)";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.82, 0, Math.PI * 2);
  ctx.stroke();

  // 8-point shaded antique star
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    const len = i % 2 === 0 ? radius * 1.16 : radius * 0.82;
    const halfW = i % 2 === 0 ? radius * 0.17 : radius * 0.12;
    const perp = a + Math.PI / 2;

    // Light half
    ctx.fillStyle = i === 0 ? "rgba(185, 58, 42, 0.85)" : "rgba(235, 210, 155, 0.72)";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
    ctx.lineTo(Math.cos(perp) * halfW, Math.sin(perp) * halfW);
    ctx.closePath();
    ctx.fill();

    // Dark half
    ctx.fillStyle = i === 0 ? "rgba(120, 30, 20, 0.85)" : "rgba(130, 100, 56, 0.78)";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
    ctx.lineTo(-Math.cos(perp) * halfW, -Math.sin(perp) * halfW);
    ctx.closePath();
    ctx.fill();
  }

  // Center brass boss
  ctx.fillStyle = "#d8b468";
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.12, 0, Math.PI * 2);
  ctx.fill();

  // Cardinal letters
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

let cachedSuite = null;

export function createEarthTextures() {
  if (cachedSuite) return cachedSuite;

  const countries = feature(worldAtlas, worldAtlas.objects.countries);
  const countryBorders = mesh(worldAtlas, worldAtlas.objects.countries, (a, b) => a !== b);
  const usStates = feature(usAtlas, usAtlas.objects.states);
  const usStateBorders = mesh(usAtlas, usAtlas.objects.states, (a, b) => a !== b);

  // ---- 1. Antique 1900s Illustrated Cartographic Color Map ----
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = TEX_W;
  colorCanvas.height = TEX_H;
  const ctx = colorCanvas.getContext("2d");

  // Deep antique Prussian-blue lithograph ocean base
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, TEX_H);
  oceanGrad.addColorStop(0.0, "#122c44");
  oceanGrad.addColorStop(0.2, "#143652");
  oceanGrad.addColorStop(0.5, "#1a4566");
  oceanGrad.addColorStop(0.8, "#143652");
  oceanGrad.addColorStop(1.0, "#10283d");
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, TEX_W, TEX_H);

  // Delicate engraved ocean latitude / longitude graticule (vintage brass ink)
  ctx.strokeStyle = "rgba(219, 191, 134, 0.16)";
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  for (let lon = -180; lon <= 180; lon += 15) {
    const x = lonToX(lon);
    ctx.moveTo(x, 0);
    ctx.lineTo(x, TEX_H);
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    const y = latToY(lat);
    ctx.moveTo(0, y);
    ctx.lineTo(TEX_W, y);
  }
  ctx.stroke();

  // Prominent antique Tropics & Equator dashed lines
  ctx.save();
  ctx.setLineDash([7, 6]);
  ctx.strokeStyle = "rgba(229, 198, 138, 0.3)";
  ctx.lineWidth = 1.0;
  for (const lat of [-23.4, 23.4]) {
    const y = latToY(lat);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(TEX_W, y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = "rgba(232, 199, 128, 0.42)";
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(0, latToY(0));
  ctx.lineTo(TEX_W, latToY(0));
  ctx.stroke();
  ctx.restore();

  // Classic 1900s compass roses & rhumb lines in the Atlantic and Pacific
  drawCompassRose(ctx, lonToX(-35), latToY(16), 34);
  drawCompassRose(ctx, lonToX(-142), latToY(-14), 32);

  // Engraved concentric coastal wave hachures (classic antique ocean shoreline ripples)
  ctx.save();
  ctx.beginPath();
  traceCollection(ctx, countries, false);
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(182, 214, 224, 0.14)";
  ctx.lineWidth = 16;
  ctx.stroke();
  ctx.strokeStyle = "rgba(18, 49, 75, 0.72)";
  ctx.lineWidth = 10;
  ctx.stroke();
  ctx.strokeStyle = "rgba(204, 224, 228, 0.28)";
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.restore();

  // Warm aged parchment / antique vellum landmass base
  const landGrad = ctx.createLinearGradient(0, 0, 0, TEX_H);
  landGrad.addColorStop(0.0, "#dcd3be"); // Frosty ivory poles
  landGrad.addColorStop(0.14, "#d8c6a1");
  landGrad.addColorStop(0.36, "#e6d4b0");
  landGrad.addColorStop(0.55, "#dfc89a");
  landGrad.addColorStop(0.75, "#e2cfa6");
  landGrad.addColorStop(0.88, "#d4c39e");
  landGrad.addColorStop(1.0, "#dfd7c3");

  ctx.beginPath();
  traceCollection(ctx, countries, false);
  ctx.fillStyle = landGrad;
  ctx.fill("evenodd");

  // Subtle tinted antique parchment texture clipped strictly inside landmasses
  ctx.save();
  ctx.beginPath();
  traceCollection(ctx, countries, false);
  ctx.clip("evenodd");

  let seed = 1904;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 420; i++) {
    const x = rand() * TEX_W;
    const y = rand() * TEX_H;
    const r = 18 + rand() * 58;
    const dark = rand() > 0.45;
    ctx.fillStyle = dark ? "rgba(128, 94, 48, 0.045)" : "rgba(255, 248, 226, 0.065)";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Hand-drawn antique inner sepia shoreline shading
  ctx.beginPath();
  traceCollection(ctx, countries, true);
  ctx.strokeStyle = "rgba(122, 86, 44, 0.34)";
  ctx.lineWidth = 6;
  ctx.lineJoin = "round";
  ctx.stroke();

  // Subtle antique US overlay with crisp 10m state coastlines
  ctx.beginPath();
  traceCollection(ctx, usStates, false);
  ctx.fillStyle = "rgba(234, 212, 168, 0.55)";
  ctx.fill("evenodd");

  ctx.restore();

  // Hand-inked antique country borders (sepia dashed)
  ctx.save();
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  traceGeometry(ctx, countryBorders, true);
  ctx.strokeStyle = "rgba(96, 67, 36, 0.62)";
  ctx.lineWidth = 1.05;
  ctx.lineJoin = "round";
  ctx.stroke();
  ctx.restore();

  // Fine antique US state borders
  ctx.beginPath();
  traceGeometry(ctx, usStateBorders, true);
  ctx.strokeStyle = "rgba(115, 82, 46, 0.52)";
  ctx.lineWidth = 0.85;
  ctx.lineJoin = "round";
  ctx.stroke();

  // Bold dark-sepia inked coastlines
  ctx.beginPath();
  traceCollection(ctx, countries, true);
  ctx.strokeStyle = "#332214";
  ctx.lineWidth = 1.25;
  ctx.lineJoin = "round";
  ctx.stroke();

  // Vintage italic serif ocean names
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const [text, lat, lon, size, rot] of OCEAN_LABELS) {
    ctx.save();
    ctx.translate(lonToX(lon), latToY(lat));
    ctx.rotate((rot * Math.PI) / 180);
    ctx.font = `italic 500 ${size}px Georgia, "Times New Roman", serif`;
    ctx.fillStyle = "rgba(229, 206, 158, 0.34)";
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  // Classic dark-sepia serif continent, country & anchor city labels
  for (const [text, lat, lon, size, alpha] of LAND_LABELS) {
    const x = lonToX(lon);
    const y = latToY(lat);
    ctx.font = `700 ${size}px Georgia, "Times New Roman", serif`;
    ctx.fillStyle = `rgba(255, 246, 224, ${alpha * 0.65})`;
    ctx.fillText(text, x + 0.8, y + 0.8);
    ctx.fillStyle = `rgba(54, 34, 16, ${alpha})`;
    ctx.fillText(text, x, y);
  }

  // Tiny classic dot markers for anchor cities
  for (const [, lat, lon] of LAND_LABELS.filter(([t]) =>
    ["NEW YORK", "LONDON", "LAGOS", "TORONTO", "MIAMI", "LOS ANGELES", "TOKYO", "SYDNEY"].includes(t)
  )) {
    ctx.fillStyle = "rgba(68, 42, 18, 0.72)";
    ctx.beginPath();
    ctx.arc(lonToX(lon), latToY(lat), 2.1, 0, Math.PI * 2);
    ctx.fill();
  }

  // ---- 2. Roughness Map (satin ocean sheen vs matte aged vellum paper) ----
  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = 1024;
  roughCanvas.height = 512;
  const rctx = roughCanvas.getContext("2d");
  rctx.save();
  rctx.scale(0.5, 0.5);
  rctx.fillStyle = "#565656";
  rctx.fillRect(0, 0, TEX_W, TEX_H);
  rctx.beginPath();
  traceCollection(rctx, countries, false);
  rctx.fillStyle = "#dfdfdf";
  rctx.fill("evenodd");
  rctx.restore();

  // ---- 3. Bump Map (gently embossed vellum continents) ----
  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = 1024;
  bumpCanvas.height = 512;
  const bctx = bumpCanvas.getContext("2d");
  bctx.save();
  bctx.scale(0.5, 0.5);
  bctx.fillStyle = "#1a1a1a";
  bctx.fillRect(0, 0, TEX_W, TEX_H);
  bctx.beginPath();
  traceCollection(bctx, countries, false);
  bctx.fillStyle = "#888888";
  bctx.fill("evenodd");
  bctx.beginPath();
  traceCollection(bctx, usStates, false);
  bctx.fillStyle = "#969696";
  bctx.fill("evenodd");
  bctx.restore();

  // ---- 4. Soft antique ivory cloud wisps (subtle drifting depth) ----
  const cloudCanvas = document.createElement("canvas");
  cloudCanvas.width = 1024;
  cloudCanvas.height = 512;
  const cctx = cloudCanvas.getContext("2d");
  cctx.clearRect(0, 0, 1024, 512);
  let cseed = 1912;
  const crand = () => {
    cseed = (cseed * 16807) % 2147483647;
    return (cseed - 1) / 2147483646;
  };
  for (let i = 0; i < 80; i++) {
    const cx = crand() * 1024;
    const cy = 48 + crand() * 416;
    const rx = 28 + crand() * 82;
    const ry = 8 + crand() * 18;
    const alpha = 0.035 + crand() * 0.065;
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

  cachedSuite = { colorCanvas, roughCanvas, bumpCanvas, cloudCanvas };
  return cachedSuite;
}
