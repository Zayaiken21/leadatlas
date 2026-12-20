// High-clarity procedural Earth texture suite built from real Natural Earth (countries-110m)
// and US Census (states-10m) TopoJSON boundaries for crisp, accurate, easy-on-the-eyes cartography.

import { feature, mesh } from "topojson-client";
import worldAtlas from "world-atlas/countries-110m.json";
import usAtlas from "us-atlas/states-10m.json";

const TEX_W = 2048;
const TEX_H = 1024;

function lonToX(lon) {
  return ((lon + 180) / 360) * TEX_W;
}

function latToY(lat) {
  return ((90 - lat) / 180) * TEX_H;
}

// Draw a GeoJSON coordinate ring while safely breaking antimeridian (+/-180) jumps.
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
      // For filled polygons, jump cleanly across the seam instead of streaking across the map.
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

const REFERENCE_LABELS = [
  ["UNITED STATES", 39.2, -98.5, 13, 0.34],
  ["CANADA", 57.5, -106.0, 12, 0.3],
  ["MEXICO", 23.8, -102.0, 10, 0.28],
  ["BRAZIL", -10.5, -52.5, 12, 0.28],
  ["EUROPE", 51.5, 14.0, 11, 0.28],
  ["AFRICA", 6.0, 21.0, 13, 0.28],
  ["ASIA", 48.0, 88.0, 13, 0.28],
  ["AUSTRALIA", -25.2, 134.0, 11, 0.28],
  ["NYC", 40.71, -74.01, 8, 0.56],
  ["LA", 34.05, -118.24, 8, 0.48],
  ["CHICAGO", 41.88, -87.63, 7, 0.46],
  ["MIAMI", 25.76, -80.19, 7, 0.46],
  ["HOUSTON", 29.76, -95.37, 7, 0.46],
  ["SEATTLE", 47.61, -122.33, 7, 0.42],
  ["TORONTO", 43.65, -79.38, 7, 0.44],
  ["LONDON", 51.51, -0.13, 8, 0.48],
  ["PARIS", 48.86, 2.35, 7, 0.42],
  ["TOKYO", 35.68, 139.69, 8, 0.46],
  ["SYDNEY", -33.87, 151.21, 7, 0.4],
];

export function createEarthTextures() {
  const countries = feature(worldAtlas, worldAtlas.objects.countries);
  const countryBorders = mesh(worldAtlas, worldAtlas.objects.countries, (a, b) => a !== b);
  const usStates = feature(usAtlas, usAtlas.objects.states);
  const usStateBorders = mesh(usAtlas, usAtlas.objects.states, (a, b) => a !== b);

  // ---- 1. Color / Albedo Map (calm midnight-royal navy, crisp borders, high pin contrast) ----
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = TEX_W;
  colorCanvas.height = TEX_H;
  const ctx = colorCanvas.getContext("2d");

  // Smooth deep royal-navy ocean gradient
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, TEX_H);
  oceanGrad.addColorStop(0.0, "#091c3a");
  oceanGrad.addColorStop(0.18, "#071733");
  oceanGrad.addColorStop(0.5, "#092149");
  oceanGrad.addColorStop(0.82, "#071733");
  oceanGrad.addColorStop(1.0, "#081934");
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, TEX_W, TEX_H);

  // Ultra-subtle latitude / longitude cartographic grid
  ctx.strokeStyle = "rgba(147, 197, 253, 0.08)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let lon = -150; lon <= 150; lon += 30) {
    const x = lonToX(lon);
    ctx.moveTo(x, 0);
    ctx.lineTo(x, TEX_H);
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const y = latToY(lat);
    ctx.moveTo(0, y);
    ctx.lineTo(TEX_W, y);
  }
  ctx.stroke();

  // Equator hair-line
  ctx.strokeStyle = "rgba(125, 211, 252, 0.14)";
  ctx.beginPath();
  ctx.moveTo(0, latToY(0));
  ctx.lineTo(TEX_W, latToY(0));
  ctx.stroke();

  // Subtle continental shelf glow beneath coastlines for crisp land/ocean separation
  ctx.save();
  ctx.beginPath();
  traceCollection(ctx, countries, false);
  ctx.strokeStyle = "rgba(56, 189, 248, 0.18)";
  ctx.lineWidth = 7;
  ctx.lineJoin = "round";
  ctx.stroke();
  ctx.strokeStyle = "rgba(56, 189, 248, 0.1)";
  ctx.lineWidth = 14;
  ctx.stroke();
  ctx.restore();

  // Calm slate-blue landmass fill (high readability & strong contrast for gold/cyan pins)
  const landGrad = ctx.createLinearGradient(0, 0, 0, TEX_H);
  landGrad.addColorStop(0.0, "#3a5780");
  landGrad.addColorStop(0.14, "#24406b");
  landGrad.addColorStop(0.35, "#1a3560");
  landGrad.addColorStop(0.65, "#183159");
  landGrad.addColorStop(0.86, "#24406b");
  landGrad.addColorStop(1.0, "#405c85");

  ctx.beginPath();
  traceCollection(ctx, countries, false);
  ctx.fillStyle = landGrad;
  ctx.fill("evenodd");

  // Overlay 10m US states so US coastlines (NYC, Long Island, Florida, Texas, California) are razor sharp
  ctx.beginPath();
  traceCollection(ctx, usStates, false);
  ctx.fillStyle = "#1d3a68";
  ctx.fill("evenodd");

  // Crisp country borders
  ctx.beginPath();
  traceGeometry(ctx, countryBorders, true);
  ctx.strokeStyle = "rgba(148, 197, 255, 0.36)";
  ctx.lineWidth = 1.05;
  ctx.lineJoin = "round";
  ctx.stroke();

  // Crisp US state borders
  ctx.beginPath();
  traceGeometry(ctx, usStateBorders, true);
  ctx.strokeStyle = "rgba(125, 211, 252, 0.44)";
  ctx.lineWidth = 0.95;
  ctx.lineJoin = "round";
  ctx.stroke();

  // Crisp world coastlines
  ctx.beginPath();
  traceCollection(ctx, countries, true);
  ctx.strokeStyle = "rgba(125, 198, 255, 0.62)";
  ctx.lineWidth = 1.15;
  ctx.lineJoin = "round";
  ctx.stroke();

  // Soft muted geographic anchor labels for quick orientation
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const [text, lat, lon, size, alpha] of REFERENCE_LABELS) {
    const x = lonToX(lon);
    const y = latToY(lat);
    ctx.font = `600 ${size}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.fillStyle = `rgba(3, 10, 24, ${Math.min(0.65, alpha + 0.15)})`;
    ctx.fillText(text, x + 1, y + 1);
    ctx.fillStyle = `rgba(219, 234, 254, ${alpha})`;
    ctx.fillText(text, x, y);
  }

  // ---- 2. Roughness Map (velvety reflective ocean sheen vs calm matte land) ----
  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = 1024;
  roughCanvas.height = 512;
  const rctx = roughCanvas.getContext("2d");
  rctx.save();
  rctx.scale(0.5, 0.5);
  rctx.fillStyle = "#3a3a3a"; // Liquid ocean specular sweep
  rctx.fillRect(0, 0, TEX_W, TEX_H);
  rctx.beginPath();
  traceCollection(rctx, countries, false);
  rctx.fillStyle = "#e0e0e0"; // Matte sculpted land
  rctx.fill("evenodd");
  rctx.restore();

  // ---- 3. Bump Map (gently raised continents for clean 3D shoreline relief) ----
  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = 1024;
  bumpCanvas.height = 512;
  const bctx = bumpCanvas.getContext("2d");
  bctx.save();
  bctx.scale(0.5, 0.5);
  bctx.fillStyle = "#141414";
  bctx.fillRect(0, 0, TEX_W, TEX_H);
  bctx.beginPath();
  traceCollection(bctx, countries, false);
  bctx.fillStyle = "#848484";
  bctx.fill("evenodd");
  bctx.beginPath();
  traceCollection(bctx, usStates, false);
  bctx.fillStyle = "#949494";
  bctx.fill("evenodd");
  bctx.restore();

  // ---- 4. Soft wispy cloud deck (delicate translucent drifting motion for living 3D depth) ----
  const cloudCanvas = document.createElement("canvas");
  cloudCanvas.width = 1024;
  cloudCanvas.height = 512;
  const cctx = cloudCanvas.getContext("2d");
  cctx.clearRect(0, 0, 1024, 512);
  let seed = 4207;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 110; i++) {
    const cx = rand() * 1024;
    const cy = 48 + rand() * 416;
    const rx = 28 + rand() * 88;
    const ry = 8 + rand() * 20;
    const alpha = 0.04 + rand() * 0.09;
    cctx.save();
    cctx.translate(cx, cy);
    cctx.rotate((rand() - 0.5) * 0.28);
    cctx.scale(1, ry / rx);
    const g = cctx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx);
    g.addColorStop(0, `rgba(219, 234, 254, ${alpha})`);
    g.addColorStop(0.55, `rgba(186, 230, 253, ${alpha * 0.45})`);
    g.addColorStop(1, "rgba(186, 230, 253, 0)");
    cctx.fillStyle = g;
    cctx.beginPath();
    cctx.arc(0, 0, rx, 0, Math.PI * 2);
    cctx.fill();
    cctx.restore();
  }

  return { colorCanvas, roughCanvas, bumpCanvas, cloudCanvas };
}
