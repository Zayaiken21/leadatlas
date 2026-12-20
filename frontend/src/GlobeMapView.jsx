import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  createBaseEarthTextures,
  getBestColorCanvas,
  latToY,
  loadHdEarthColorCanvas,
  lonToX,
  TEX_H,
  TEX_W,
} from "./worldMapData.js";

const GLOBE_RADIUS = 1.65;
const BASE_GLOBAL_DISTANCE = 5.0;
const BASE_AREA_DISTANCE = 2.62;
const BASE_PIN_DISTANCE = 2.02;
const CLUSTER_RADIUS_PX = 28;

const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _vecProj = new THREE.Vector3();
const _vecUp = new THREE.Vector3(0, 1, 0);
const _vecZ = new THREE.Vector3(0, 0, 1);
const _quat = new THREE.Quaternion();
const _mat = new THREE.Matrix4();
const _scale = new THREE.Vector3();
const _color = new THREE.Color();
const _camGoal = new THREE.Vector3();

function latLonToVec3(lat, lon, radius, out = new THREE.Vector3()) {
  const phi = THREE.MathUtils.degToRad(90 - lat);
  const theta = THREE.MathUtils.degToRad(lon + 180);
  const sinPhi = Math.sin(phi);
  out.set(
    -radius * sinPhi * Math.cos(theta),
    radius * Math.cos(phi),
    radius * sinPhi * Math.sin(theta)
  );
  return out;
}

function getAspectFit(aspect) {
  if (!Number.isFinite(aspect) || aspect >= 1) return 1;
  return Math.min(2.25, 1.12 / Math.max(aspect, 0.44));
}

function detectSoftwareGl() {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    if (!gl) return true;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || "");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function computeBaseFocusDistance(pins) {
  if (!Array.isArray(pins) || pins.length <= 1) return BASE_AREA_DISTANCE;
  let minLat = 90;
  let maxLat = -90;
  let minLon = 180;
  let maxLon = -180;
  for (const p of pins) {
    if (p._pinLat < minLat) minLat = p._pinLat;
    if (p._pinLat > maxLat) maxLat = p._pinLat;
    if (p._pinLon < minLon) minLon = p._pinLon;
    if (p._pinLon > maxLon) maxLon = p._pinLon;
  }
  const span = Math.max(maxLat - minLat, maxLon - minLon);
  if (span <= 0.45) return 2.28;
  if (span <= 2.2) return BASE_AREA_DISTANCE;
  if (span <= 8) return 3.15;
  if (span <= 20) return 3.85;
  if (span <= 42) return 4.55;
  return BASE_GLOBAL_DISTANCE;
}

function pinHex(b) {
  if (Number(b.opportunity_score) >= 75) return "#d97706";
  if (b.website_status === "no_website") return "#dc2626";
  return "#2563eb";
}

function pinInt(b) {
  if (Number(b.opportunity_score) >= 75) return 0xf59e0b;
  if (b.website_status === "no_website") return 0xdc2626;
  return 0x2563eb;
}

function pinPriorityRank(b) {
  if (Number(b.opportunity_score) >= 75) return 3;
  if (b.website_status === "no_website") return 2;
  return 1;
}

function formatStatus(status) {
  const s = String(status || "").replaceAll("_", " ").trim();
  if (!s) return "Unverified";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatPhone(b) {
  if (Array.isArray(b.phones) && b.phones.length > 0) return b.phones[0];
  return b.phone || null;
}

function siteHref(url) {
  if (!url) return null;
  const trimmed = String(url).trim();
  if (!trimmed) return null;
  return trimmed.includes("://") ? trimmed : `https://${trimmed}`;
}

function clusterProjectedPoints(points, radiusPx = CLUSTER_RADIUS_PX) {
  const clusters = [];
  for (const pt of points) {
    if (pt.pinned) {
      clusters.push({
        x: pt.x,
        y: pt.y,
        items: [pt],
        bestRank: pinPriorityRank(pt.biz),
        color: pinHex(pt.biz),
        isCluster: false,
        isSelected: pt.isSelected,
        isHovered: pt.isHovered,
      });
      continue;
    }

    let matched = null;
    for (const cl of clusters) {
      if (cl.isSelected || cl.isHovered) continue;
      if (Math.hypot(pt.x - cl.x, pt.y - cl.y) < radiusPx) {
        matched = cl;
        break;
      }
    }

    if (matched) {
      const n = matched.items.length;
      matched.x = (matched.x * n + pt.x) / (n + 1);
      matched.y = (matched.y * n + pt.y) / (n + 1);
      matched.items.push(pt);
      matched.isCluster = true;
      const r = pinPriorityRank(pt.biz);
      if (r > matched.bestRank) {
        matched.bestRank = r;
        matched.color = pinHex(pt.biz);
      }
    } else {
      clusters.push({
        x: pt.x,
        y: pt.y,
        items: [pt],
        bestRank: pinPriorityRank(pt.biz),
        color: pinHex(pt.biz),
        isCluster: false,
        isSelected: false,
        isHovered: false,
      });
    }
  }
  return clusters;
}

// Interactive 2D vintage illustrated atlas map with crisp numbered pins & click-to-zoom clustering
function VintageMap2D({
  pinnedBusinesses,
  selected,
  hovered,
  onSelect,
  onHover,
  onScrollCard,
  apiRef,
  resetKey,
}) {
  const canvasRef = useRef(null);
  const viewRef = useRef({ cx: TEX_W * 0.5, cy: TEX_H * 0.5, zoom: 1.0 });
  const dragRef = useRef({ active: false, lastX: 0, lastY: 0, moved: false });
  const clustersRef = useRef([]);

  const fitToPins = (pins) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = canvas.clientWidth || 320;
    const h = canvas.clientHeight || 320;
    if (!pins || pins.length === 0) {
      viewRef.current = {
        cx: TEX_W * 0.5,
        cy: TEX_H * 0.5,
        zoom: Math.max(w / TEX_W, h / TEX_H),
      };
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const b of pins) {
      const x = lonToX(b._pinLon);
      const y = latToY(b._pinLat);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const spanX = Math.max(20, maxX - minX);
    const spanY = Math.max(16, maxY - minY);
    const pad = 0.62;
    const zoom = THREE.MathUtils.clamp(
      Math.min((w * pad) / spanX, (h * pad) / spanY),
      Math.max(w / TEX_W, h / TEX_H),
      28
    );
    viewRef.current = { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, zoom };
  };

  useEffect(() => {
    fitToPins(pinnedBusinesses);
  }, [resetKey]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    let atlasImg = getBestColorCanvas();
    let raf = 0;
    let active = true;

    const drawPinBadge = (x, y, label, fill, active, isCluster) => {
      const r = isCluster ? 14 : active ? 15 : 12;
      ctx.save();

      // Ground drop shadow
      ctx.fillStyle = "rgba(5, 10, 22, 0.45)";
      ctx.beginPath();
      ctx.ellipse(x, y + r + (isCluster ? 3 : 6), r * 0.72, 3.2, 0, 0, Math.PI * 2);
      ctx.fill();

      // Brass teardrop stem for individual pins
      if (!isCluster) {
        ctx.fillStyle = active ? "#fef08a" : "#fff8eb";
        ctx.beginPath();
        ctx.moveTo(x - r * 0.48, y + r * 0.45);
        ctx.lineTo(x + r * 0.48, y + r * 0.45);
        ctx.lineTo(x, y + r + 5.5);
        ctx.closePath();
        ctx.fill();
      }

      // Outer crisp ring
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.lineWidth = active ? 2.6 : 1.9;
      ctx.strokeStyle = active ? "#fef08a" : isCluster ? "#f6e7c6" : "#fffdf7";
      ctx.stroke();

      if (isCluster) {
        ctx.lineWidth = 1;
        ctx.strokeStyle = "rgba(18, 28, 48, 0.45)";
        ctx.beginPath();
        ctx.arc(x, y, r - 2.6, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.font = `700 ${label.length >= 3 ? 9.5 : 11}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, x, y + 0.5);

      ctx.restore();
    };

    const draw = () => {
      const w = Math.max(canvas.clientWidth, 1);
      const h = Math.max(canvas.clientHeight, 1);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const minZoom = Math.max(w / TEX_W, h / TEX_H);
      const v = viewRef.current;
      v.zoom = THREE.MathUtils.clamp(v.zoom, minZoom, 40);
      const halfTexW = w / 2 / v.zoom;
      const halfTexH = h / 2 / v.zoom;
      v.cx = THREE.MathUtils.clamp(v.cx, halfTexW, TEX_W - halfTexW);
      v.cy = THREE.MathUtils.clamp(v.cy, halfTexH, TEX_H - halfTexH);

      ctx.fillStyle = "#10283d";
      ctx.fillRect(0, 0, w, h);

      ctx.drawImage(
        atlasImg,
        w / 2 - v.cx * v.zoom,
        h / 2 - v.cy * v.zoom,
        TEX_W * v.zoom,
        TEX_H * v.zoom
      );

      // Subtle antique brass vignette framing
      const vig = ctx.createRadialGradient(
        w / 2,
        h / 2,
        Math.min(w, h) * 0.36,
        w / 2,
        h / 2,
        Math.max(w, h) * 0.76
      );
      vig.addColorStop(0, "rgba(0,0,0,0)");
      vig.addColorStop(1, "rgba(7, 14, 28, 0.44)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);

      const projected = [];
      for (const b of pinnedBusinesses) {
        const sx = w / 2 + (lonToX(b._pinLon) - v.cx) * v.zoom;
        const sy = h / 2 + (latToY(b._pinLat) - v.cy) * v.zoom;
        if (sx < -32 || sx > w + 32 || sy < -32 || sy > h + 32) continue;
        const isSel = selected?.id === b.id;
        const isHov = hovered?.id === b.id;
        projected.push({
          biz: b,
          x: sx,
          y: sy,
          isSelected: isSel,
          isHovered: isHov,
          pinned: isSel || isHov,
        });
      }

      // Draw regular items/clusters first, selected/hovered on top
      const clusters = clusterProjectedPoints(projected, 29);
      clusters.sort((a, b) => Number(a.isSelected || a.isHovered) - Number(b.isSelected || b.isHovered));
      clustersRef.current = clusters;

      for (const cl of clusters) {
        const isActive = cl.isSelected || cl.isHovered;
        if (cl.isCluster) {
          drawPinBadge(cl.x, cl.y, String(cl.items.length), cl.color, false, true);
        } else {
          const item = cl.items[0];
          drawPinBadge(
            cl.x,
            cl.y - (isActive ? 17 : 13),
            String(item.biz._index),
            cl.color,
            isActive,
            false
          );
        }
      }

      // Floating serif callout label for active/hovered pin
      const activeCl = clusters.find((c) => !c.isCluster && (c.isHovered || c.isSelected));
      if (activeCl) {
        const biz = activeCl.items[0].biz;
        const raw = `${biz._index}. ${biz.name}`;
        const label = raw.length > 30 ? `${raw.slice(0, 29)}…` : raw;
        ctx.font = '700 12px Georgia, "Times New Roman", serif';
        const tw = ctx.measureText(label).width;
        const bx = THREE.MathUtils.clamp(activeCl.x - tw / 2 - 10, 10, w - tw - 30);
        const by = Math.max(10, activeCl.y - 58);
        ctx.fillStyle = "rgba(8, 17, 36, 0.94)";
        ctx.strokeStyle = "rgba(226, 190, 112, 0.85)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, tw + 20, 26, 7);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#fcf4e3";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(label, bx + 10, by + 13);
      }
    };

    if (viewRef.current.zoom <= 1.01 && pinnedBusinesses.length > 0) {
      fitToPins(pinnedBusinesses);
    }
    draw();

    // Seamlessly upgrade 2D atlas to sharper 50m coastlines + US state borders once ready
    loadHdEarthColorCanvas().then((hd) => {
      if (active && hd && hd !== atlasImg) {
        atlasImg = hd;
        draw();
      }
    });

    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(draw);
    });
    ro.observe(canvas);

    apiRef.current = {
      focusArea: () => {
        fitToPins(pinnedBusinesses);
        draw();
      },
      focusGlobal: () => {
        const w = Math.max(canvas.clientWidth, 1);
        const h = Math.max(canvas.clientHeight, 1);
        viewRef.current = {
          cx: TEX_W * 0.5,
          cy: TEX_H * 0.5,
          zoom: Math.max(w / TEX_W, h / TEX_H),
        };
        draw();
      },
      focusPin: (b) => {
        onSelect(b);
        const v = viewRef.current;
        v.cx = lonToX(b._pinLon);
        v.cy = latToY(b._pinLat);
        v.zoom = Math.max(v.zoom, 10);
        draw();
      },
      zoomBy: (factor) => {
        viewRef.current.zoom /= factor;
        draw();
      },
      syncSceneData: () => {},
    };

    const pickCluster = (clientX, clientY) => {
      const rect = canvas.getBoundingClientRect();
      const mx = clientX - rect.left;
      const my = clientY - rect.top;
      let best = null;
      let bestD = 22;
      for (const cl of clustersRef.current) {
        const cy = cl.isCluster ? cl.y : cl.y - 13;
        const d = Math.hypot(mx - cl.x, my - cy);
        if (d < bestD) {
          bestD = d;
          best = cl;
        }
      }
      return best;
    };

    const onDown = (e) => {
      dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY, moved: false };
      canvas.setPointerCapture?.(e.pointerId);
    };
    const onMove = (e) => {
      if (dragRef.current.active) {
        const dx = e.clientX - dragRef.current.lastX;
        const dy = e.clientY - dragRef.current.lastY;
        if (Math.hypot(dx, dy) > 3) dragRef.current.moved = true;
        viewRef.current.cx -= dx / viewRef.current.zoom;
        viewRef.current.cy -= dy / viewRef.current.zoom;
        dragRef.current.lastX = e.clientX;
        dragRef.current.lastY = e.clientY;
        draw();
      } else {
        const hit = pickCluster(e.clientX, e.clientY);
        canvas.style.cursor = hit ? "pointer" : "grab";
        const nextHover = hit && !hit.isCluster ? hit.items[0].biz : null;
        if ((nextHover?.id || null) !== (hovered?.id || null)) {
          onHover(nextHover);
        }
      }
    };
    const onUp = (e) => {
      const wasDrag = dragRef.current.moved;
      dragRef.current.active = false;
      if (!wasDrag) {
        const hit = pickCluster(e.clientX, e.clientY);
        if (hit) {
          if (hit.isCluster) {
            const avgLat =
              hit.items.reduce((s, p) => s + p.biz._pinLat, 0) / hit.items.length;
            const avgLon =
              hit.items.reduce((s, p) => s + p.biz._pinLon, 0) / hit.items.length;
            viewRef.current.cx = lonToX(avgLon);
            viewRef.current.cy = latToY(avgLat);
            viewRef.current.zoom = Math.min(36, viewRef.current.zoom * 2.4);
            draw();
          } else {
            const biz = hit.items[0].biz;
            onSelect(biz);
            onScrollCard(biz.id);
          }
        }
      }
    };
    const onWheel = (e) => {
      e.preventDefault();
      viewRef.current.zoom *= e.deltaY < 0 ? 1.2 : 0.84;
      draw();
    };

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      active = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [pinnedBusinesses, selected?.id, hovered?.id]);

  return <canvas ref={canvasRef} className="vintage-2d-canvas" />;
}

export default function GlobeMapView({
  businesses = [],
  lastJob = null,
  activeCategoryLabel = "",
}) {
  const mountRef = useRef(null);
  const pinLayerRef = useRef(null);
  const pinPoolRef = useRef([]);
  const labelRef = useRef(null);
  const cardRefs = useRef(new Map());

  const [mode, setMode] = useState("3d");
  const [selected, setSelected] = useState(null);
  const [hovered, setHovered] = useState(null);
  const [autoSpin, setAutoSpin] = useState(true);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all"); // "all" | "priority" | "no_website"
  const [mobileTab, setMobileTab] = useState("split"); // "split" | "map" | "list"

  // Reset filters and selection whenever a new discovery run arrives
  useEffect(() => {
    setSelected(null);
    setHovered(null);
    setQuery("");
    setStatusFilter("all");
  }, [lastJob?.id]);

  // All valid mapped businesses in stable numbered order
  const allPinned = useMemo(() => {
    const valid = businesses.filter(
      (b) => Number.isFinite(Number(b.latitude)) && Number.isFinite(Number(b.longitude))
    );
    const counts = new Map();
    return valid.map((b, idx) => {
      const lat = Number(b.latitude);
      const lon = Number(b.longitude);
      const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
      const seen = counts.get(key) || 0;
      counts.set(key, seen + 1);
      const base = { ...b, _index: idx + 1 };
      if (seen === 0) return { ...base, _pinLat: lat, _pinLon: lon };
      const angle = seen * 2.39996;
      const offset = 0.002 * Math.sqrt(seen);
      return {
        ...base,
        _pinLat: lat + Math.sin(angle) * offset,
        _pinLon: lon + Math.cos(angle) * offset,
      };
    });
  }, [businesses]);

  const counts = useMemo(() => {
    let priority = 0;
    let noSite = 0;
    for (const b of allPinned) {
      if (Number(b.opportunity_score) >= 75) priority += 1;
      if (b.website_status === "no_website") noSite += 1;
    }
    return { all: allPinned.length, priority, noSite };
  }, [allPinned]);

  const pinnedBusinesses = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allPinned.filter((b) => {
      if (statusFilter === "priority" && Number(b.opportunity_score) < 75) return false;
      if (statusFilter === "no_website" && b.website_status !== "no_website") return false;
      if (!q) return true;
      return [
        b.name,
        b.address,
        b.city,
        b.region,
        b.country,
        b.category,
        formatPhone(b) || "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [allPinned, query, statusFilter]);

  const areaCenter = useMemo(() => {
    if (pinnedBusinesses.length > 0) {
      const avgLat =
        pinnedBusinesses.reduce((sum, b) => sum + b._pinLat, 0) / pinnedBusinesses.length;
      const avgLon =
        pinnedBusinesses.reduce((sum, b) => sum + b._pinLon, 0) / pinnedBusinesses.length;
      return {
        lat: avgLat,
        lon: avgLon,
        label:
          lastJob?.resolved_area_name ||
          lastJob?.search_area_label ||
          pinnedBusinesses[0].city ||
          "Discovered area",
        distance: computeBaseFocusDistance(pinnedBusinesses),
      };
    }
    if (
      Number.isFinite(Number(lastJob?.search_center_lat)) &&
      Number.isFinite(Number(lastJob?.search_center_lon))
    ) {
      return {
        lat: Number(lastJob.search_center_lat),
        lon: Number(lastJob.search_center_lon),
        label: lastJob.resolved_area_name || lastJob.area_name || "Selected area",
        distance: BASE_AREA_DISTANCE,
      };
    }
    return { lat: 20, lon: 0, label: "World Atlas", distance: BASE_GLOBAL_DISTANCE };
  }, [lastJob, pinnedBusinesses]);

  const scrollCardIntoView = (id) => {
    const node = cardRefs.current.get(id);
    if (node) node.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const dataRef = useRef({
    pinnedBusinesses,
    areaCenter,
    autoSpin,
    selected,
    hovered,
  });
  dataRef.current = { pinnedBusinesses, areaCenter, autoSpin, selected, hovered };

  const controlsApiRef = useRef({
    focusArea: () => {},
    focusGlobal: () => {},
    focusPin: () => {},
    focusCluster: () => {},
    zoomBy: () => {},
    syncSceneData: () => {},
  });

  // Smoothly fly camera to the newly discovered area when a run finishes
  useEffect(() => {
    if (lastJob?.id) {
      controlsApiRef.current.focusArea?.();
    }
  }, [lastJob?.id]);

  useEffect(() => {
    if (mode !== "3d") return undefined;
    const container = mountRef.current;
    const pinLayer = pinLayerRef.current;
    if (!container || !pinLayer) return undefined;

    const isSoftwareGl = detectSoftwareGl();
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const scene = new THREE.Scene();

    const width = Math.max(container.clientWidth, 240);
    const height = Math.max(container.clientHeight, 240);
    let currentFit = getAspectFit(width / height);

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.05, 120);
    latLonToVec3(
      areaCenter.lat + 10,
      areaCenter.lon - 48,
      BASE_GLOBAL_DISTANCE * currentFit * 1.04,
      camera.position
    );

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.14;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x030714, 0);
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.touchAction = "none";
    container.appendChild(renderer.domElement);

    let envTex = null;
    if (!isSoftwareGl) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;
      pmrem.dispose();
    }

    const hemi = new THREE.HemisphereLight(0xfff4d9, 0x0c1e3e, isSoftwareGl ? 1.45 : 1.18);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff2d1, isSoftwareGl ? 2.25 : 2.08);
    keyLight.position.set(5.2, 4.0, 5.4);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x60a5fa, 1.15);
    rimLight.position.set(-5.0, 2.0, -4.6);
    scene.add(rimLight);

    const maxAniso = isSoftwareGl ? 1 : Math.min(renderer.capabilities.getMaxAnisotropy?.() || 4, 8);
    const { roughCanvas, bumpCanvas, cloudCanvas } = createBaseEarthTextures();
    const initialColor = getBestColorCanvas();

    let colorTex = new THREE.CanvasTexture(initialColor);
    colorTex.colorSpace = THREE.SRGBColorSpace;
    colorTex.anisotropy = maxAniso;

    const roughTex = new THREE.CanvasTexture(roughCanvas);
    roughTex.colorSpace = THREE.NoColorSpace;
    roughTex.anisotropy = maxAniso;

    const bumpTex = new THREE.CanvasTexture(bumpCanvas);
    bumpTex.colorSpace = THREE.NoColorSpace;
    bumpTex.anisotropy = maxAniso;

    const cloudTex = new THREE.CanvasTexture(cloudCanvas);
    cloudTex.colorSpace = THREE.SRGBColorSpace;
    cloudTex.anisotropy = maxAniso;

    const globeGroup = new THREE.Group();
    scene.add(globeGroup);

    const earthGeo = new THREE.SphereGeometry(GLOBE_RADIUS, 64, 44);
    const earthMat = new THREE.MeshPhysicalMaterial({
      map: colorTex,
      roughnessMap: roughTex,
      bumpMap: bumpTex,
      bumpScale: 0.025,
      roughness: 0.72,
      metalness: 0.06,
      clearcoat: isSoftwareGl ? 0 : 0.22,
      clearcoatRoughness: 0.48,
    });
    globeGroup.add(new THREE.Mesh(earthGeo, earthMat));

    const cloudGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.01, 44, 32);
    const cloudMat = new THREE.MeshStandardMaterial({
      map: cloudTex,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      roughness: 1.0,
      metalness: 0.0,
    });
    const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    globeGroup.add(cloudMesh);

    // Brushed antique brass meridian cradle framing the globe
    const brassRingGeo = new THREE.TorusGeometry(GLOBE_RADIUS * 1.08, 0.015, 16, 128);
    const brassRingMat = new THREE.MeshStandardMaterial({
      color: 0xc99c43,
      metalness: 0.88,
      roughness: 0.28,
      emissive: new THREE.Color(0x3a2608),
      emissiveIntensity: 0.22,
    });
    const brassRing = new THREE.Mesh(brassRingGeo, brassRingMat);
    brassRing.rotation.y = Math.PI * 0.15;
    scene.add(brassRing);

    const eqRingGeo = new THREE.TorusGeometry(GLOBE_RADIUS * 1.08, 0.005, 10, 128);
    const eqRingMat = new THREE.MeshStandardMaterial({
      color: 0xe3c072,
      metalness: 0.85,
      roughness: 0.3,
    });
    const eqRing = new THREE.Mesh(eqRingGeo, eqRingMat);
    eqRing.rotation.x = Math.PI / 2;
    scene.add(eqRing);

    const haloGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.18, 48, 36);
    const haloMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0x2563eb) },
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(-normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
          float rim = pow(max(0.0, dot(vNormal, vViewDir)), 3.3);
          gl_FragColor = vec4(uColor * 1.25, rim * 0.36);
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    globeGroup.add(new THREE.Mesh(haloGeo, haloMat));

    const starCount = 240;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 11 + Math.random() * 14;
      const u = Math.random() * 2 - 1;
      const theta = Math.random() * Math.PI * 2;
      const rad = Math.sqrt(1 - u * u);
      starPositions[i * 3] = r * rad * Math.cos(theta);
      starPositions[i * 3 + 1] = r * u;
      starPositions[i * 3 + 2] = r * rad * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
    const starMat = new THREE.PointsMaterial({
      size: 0.036,
      color: 0xf4e8cc,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);

    // Expanding antique-gold ripple ring under the active pin
    const selRingGeo = new THREE.RingGeometry(0.022, 0.036, 32);
    const selRingMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const selRing = new THREE.Mesh(selRingGeo, selRingMat);
    selRing.visible = false;
    globeGroup.add(selRing);

    // Physical brass anchor pins rooted on the globe surface (visual depth under the numbered badges)
    const pinBaseGeo = new THREE.CircleGeometry(0.013, 18);
    pinBaseGeo.rotateX(-Math.PI / 2);
    const pinStemGeo = new THREE.CylinderGeometry(0.0022, 0.0036, 0.055, 8);
    const pinHeadGeo = new THREE.SphereGeometry(0.012, 14, 10);

    const pinBaseMat = new THREE.MeshBasicMaterial({
      color: 0x1a120a,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const pinStemMat = new THREE.MeshStandardMaterial({
      color: 0xe6bf6e,
      metalness: 0.88,
      roughness: 0.24,
    });
    const pinHeadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.2,
      metalness: 0.14,
      emissive: new THREE.Color(0x2a1b0e),
      emissiveIntensity: 0.18,
    });

    const MAX_PINS = 500;
    const baseMesh = new THREE.InstancedMesh(pinBaseGeo, pinBaseMat, MAX_PINS);
    const stemMesh = new THREE.InstancedMesh(pinStemGeo, pinStemMat, MAX_PINS);
    const headMesh = new THREE.InstancedMesh(pinHeadGeo, pinHeadMat, MAX_PINS);
    baseMesh.frustumCulled = false;
    stemMesh.frustumCulled = false;
    headMesh.frustumCulled = false;
    globeGroup.add(baseMesh, stemMesh, headMesh);

    let currentPinScale = 0.85;

    function rebuildPins(items, pinScale = 0.85, selectedId = null, hoveredId = null) {
      const count = Math.min(items.length, MAX_PINS);
      baseMesh.count = count;
      stemMesh.count = count;
      headMesh.count = count;
      const stemHeight = 0.055 * pinScale;

      for (let i = 0; i < count; i++) {
        const b = items[i];
        const isSel = selectedId && b.id === selectedId;
        const isHov = hoveredId && b.id === hoveredId;
        const emphasis = isSel ? 1.4 : isHov ? 1.2 : 1.0;
        const pScale = pinScale * emphasis;
        const sHeight = stemHeight * emphasis;

        latLonToVec3(b._pinLat, b._pinLon, GLOBE_RADIUS + 0.002, _vecA);
        _vecB.copy(_vecA).normalize();
        _quat.setFromUnitVectors(_vecUp, _vecB);

        _scale.set(pScale, pScale, pScale);
        _mat.compose(_vecA, _quat, _scale);
        baseMesh.setMatrixAt(i, _mat);

        _vecA.copy(_vecB).multiplyScalar(GLOBE_RADIUS + sHeight * 0.5 + 0.002);
        _scale.set(pScale, pScale, pScale);
        _mat.compose(_vecA, _quat, _scale);
        stemMesh.setMatrixAt(i, _mat);

        _vecA.copy(_vecB).multiplyScalar(GLOBE_RADIUS + sHeight + 0.006 * pScale);
        _scale.set(pScale, pScale, pScale);
        _mat.compose(_vecA, _quat, _scale);
        headMesh.setMatrixAt(i, _mat);

        if (isSel) _color.setHex(0xfef08a);
        else if (isHov) _color.setHex(0xfffbeb);
        else _color.setHex(pinInt(b));
        headMesh.setColorAt(i, _color);
      }

      baseMesh.instanceMatrix.needsUpdate = true;
      stemMesh.instanceMatrix.needsUpdate = true;
      headMesh.instanceMatrix.needsUpdate = true;
      if (headMesh.instanceColor) headMesh.instanceColor.needsUpdate = true;
      baseMesh.computeBoundingSphere();
      stemMesh.computeBoundingSphere();
      headMesh.computeBoundingSphere();
    }

    // Create a pool of reusable GPU-composited HTML numbered pin badges (zero per-frame React re-renders!)
    pinLayer.innerHTML = "";
    const MAX_BADGES = 120;
    const pool = [];
    for (let i = 0; i < MAX_BADGES; i++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "atlas-pin";
      btn.style.display = "none";
      btn.dataset.idx = String(i);
      btn.addEventListener("pointerenter", () => {
        const meta = btn._cluster;
        if (meta && !meta.isCluster) {
          setHovered(meta.items[0].biz);
        }
      });
      btn.addEventListener("pointerleave", () => {
        setHovered(null);
      });
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const meta = btn._cluster;
        if (!meta) return;
        if (meta.isCluster) {
          controlsApiRef.current.focusCluster(meta.items.map((p) => p.biz));
        } else {
          const biz = meta.items[0].biz;
          controlsApiRef.current.focusPin(biz);
          scrollCardIntoView(biz.id);
        }
      });
      pinLayer.appendChild(btn);
      pool.push(btn);
    }
    pinPoolRef.current = pool;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.rotateSpeed = 0.55;
    controls.zoomSpeed = 0.85;

    function updateDistanceLimits() {
      currentFit = getAspectFit(camera.aspect);
      controls.minDistance = 1.9;
      controls.maxDistance = Math.max(7.2, BASE_GLOBAL_DISTANCE * currentFit * 1.45);
    }
    updateDistanceLimits();

    rebuildPins(
      dataRef.current.pinnedBusinesses,
      currentPinScale,
      dataRef.current.selected?.id,
      dataRef.current.hovered?.id
    );

    let transition = null;
    let targetZoomDist = null;

    const startCameraTransition = (lat, lon, baseDist, spinOffset = 0, duration = 1.25) => {
      targetZoomDist = null;
      const targetDist = THREE.MathUtils.clamp(
        baseDist * currentFit,
        controls.minDistance,
        controls.maxDistance
      );
      if (reducedMotion || isSoftwareGl) {
        latLonToVec3(lat, lon, targetDist, camera.position);
        camera.lookAt(0, 0, 0);
        transition = null;
        return;
      }
      transition = {
        elapsed: 0,
        duration,
        targetLat: lat,
        targetLon: lon,
        startDist: camera.position.length(),
        targetDist,
        spinOffset,
      };
    };

    startCameraTransition(
      areaCenter.lat,
      areaCenter.lon,
      areaCenter.distance || BASE_AREA_DISTANCE,
      -0.36,
      1.45
    );

    controls.addEventListener("start", () => {
      transition = null;
      targetZoomDist = null;
      setAutoSpin(false);
    });

    controlsApiRef.current = {
      focusArea: () => {
        setAutoSpin(false);
        const c = dataRef.current.areaCenter;
        startCameraTransition(c.lat, c.lon, c.distance || BASE_AREA_DISTANCE, -0.18, 1.1);
      },
      focusGlobal: () => {
        const c = dataRef.current.areaCenter;
        startCameraTransition(
          Math.max(-35, Math.min(45, c.lat * 0.4 + 10)),
          c.lon,
          BASE_GLOBAL_DISTANCE,
          0.14,
          1.1
        );
      },
      focusPin: (b) => {
        setAutoSpin(false);
        setSelected(b);
        startCameraTransition(b._pinLat, b._pinLon, BASE_PIN_DISTANCE, 0, 0.9);
      },
      focusCluster: (items) => {
        setAutoSpin(false);
        const avgLat = items.reduce((s, p) => s + p._pinLat, 0) / items.length;
        const avgLon = items.reduce((s, p) => s + p._pinLon, 0) / items.length;
        const nextDist = Math.max(1.94, camera.position.length() * 0.62);
        startCameraTransition(avgLat, avgLon, nextDist / Math.max(0.5, currentFit), 0, 0.75);
      },
      zoomBy: (factor) => {
        transition = null;
        const base = targetZoomDist ?? camera.position.length();
        targetZoomDist = THREE.MathUtils.clamp(
          base * factor,
          controls.minDistance,
          controls.maxDistance
        );
      },
      syncSceneData: (items, selectedId, hoveredId) => {
        rebuildPins(items, currentPinScale, selectedId, hoveredId);
      },
    };

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(entry.contentRect.width, 240);
        const h = Math.max(entry.contentRect.height, 240);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        updateDistanceLimits();
      }
    });
    resizeObserver.observe(container);

    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();

    function updateProjectedPins() {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w < 10 || h < 10) return;

      const items = dataRef.current.pinnedBusinesses;
      const selId = dataRef.current.selected?.id || null;
      const hovId = dataRef.current.hovered?.id || null;
      const camDir = _vecB.copy(camera.position).normalize();
      const projected = [];

      for (let i = 0; i < items.length; i++) {
        const b = items[i];
        latLonToVec3(b._pinLat, b._pinLon, GLOBE_RADIUS + 0.055 * currentPinScale, _vecProj);
        _vecA.copy(_vecProj).normalize();
        // Cull pins rotated behind the horizon of the 3D globe
        if (camDir.dot(_vecA) < 0.14) continue;
        _vecProj.project(camera);
        if (_vecProj.z < -1 || _vecProj.z > 1) continue;
        const x = (_vecProj.x * 0.5 + 0.5) * w;
        const y = (-_vecProj.y * 0.5 + 0.5) * h;
        if (x < -28 || x > w + 28 || y < -28 || y > h + 28) continue;
        const isSel = selId === b.id;
        const isHov = hovId === b.id;
        projected.push({
          biz: b,
          x,
          y,
          isSelected: isSel,
          isHovered: isHov,
          pinned: isSel || isHov,
        });
      }

      const clusters = clusterProjectedPoints(projected, CLUSTER_RADIUS_PX);
      const count = Math.min(clusters.length, MAX_BADGES);

      for (let i = 0; i < MAX_BADGES; i++) {
        const btn = pool[i];
        if (i >= count) {
          if (btn.style.display !== "none") btn.style.display = "none";
          btn._cluster = null;
          continue;
        }
        const cl = clusters[i];
        btn._cluster = cl;
        const isActive = cl.isSelected || cl.isHovered;
        const text = cl.isCluster ? String(cl.items.length) : String(cl.items[0].biz._index);
        if (btn.textContent !== text) btn.textContent = text;
        btn.className = cl.isCluster
          ? "atlas-pin atlas-cluster"
          : isActive
            ? "atlas-pin active"
            : "atlas-pin";
        btn.style.background = cl.color;
        btn.style.zIndex = cl.isSelected ? "14" : cl.isHovered ? "13" : cl.isCluster ? "9" : "8";
        btn.style.display = "inline-flex";
        btn.style.transform = `translate3d(${cl.x.toFixed(1)}px, ${cl.y.toFixed(1)}px, 0) translate(-50%, ${cl.isCluster ? "-50%" : "-100%"})`;
        btn.setAttribute(
          "aria-label",
          cl.isCluster
            ? `Cluster of ${cl.items.length} businesses — click to zoom in`
            : `${cl.items[0].biz._index}. ${cl.items[0].biz.name}`
        );
      }

      // Floating name callout label above hovered or selected pin
      const lbl = labelRef.current;
      if (lbl) {
        const active = dataRef.current.hovered || dataRef.current.selected;
        if (!active) {
          lbl.style.opacity = "0";
        } else {
          latLonToVec3(
            active._pinLat,
            active._pinLon,
            GLOBE_RADIUS + 0.055 * currentPinScale,
            _vecProj
          );
          _vecA.copy(_vecProj).normalize();
          if (camDir.dot(_vecA) < 0.14) {
            lbl.style.opacity = "0";
          } else {
            _vecProj.project(camera);
            const lx = THREE.MathUtils.clamp((_vecProj.x * 0.5 + 0.5) * w, 84, w - 84);
            const ly = THREE.MathUtils.clamp((-_vecProj.y * 0.5 + 0.5) * h - 42, 34, h - 24);
            lbl.style.opacity = "1";
            lbl.style.transform = `translate(-50%, -100%) translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0)`;
          }
        }
      }
    }

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      const elapsedSec = now * 0.001;

      cloudMesh.rotation.y += dt * 0.011;
      stars.rotation.y += dt * 0.0025;
      keyLight.position.x = 5.2 + Math.sin(elapsedSec * 0.2) * 0.8;
      keyLight.position.y = 3.8 + Math.cos(elapsedSec * 0.16) * 0.4;
      starMat.opacity = 0.38 + 0.08 * Math.sin(elapsedSec * 0.85);

      if (transition) {
        transition.elapsed += dt;
        const rawT = Math.min(1, transition.elapsed / transition.duration);
        const ease = 1 - Math.pow(1 - rawT, 3);
        const sweep = (1 - ease) * transition.spinOffset * 48;
        latLonToVec3(transition.targetLat, transition.targetLon + sweep, 1, _camGoal);
        const dist = THREE.MathUtils.lerp(transition.startDist, transition.targetDist, ease);
        _camGoal.multiplyScalar(dist);
        camera.position.lerp(_camGoal, 1 - Math.exp(-dt * 5.4));
        camera.lookAt(0, 0, 0);
        if (rawT >= 1 && camera.position.distanceTo(_camGoal) < 0.014) {
          transition = null;
        }
      } else {
        if (targetZoomDist !== null) {
          const cur = camera.position.length();
          const next = THREE.MathUtils.lerp(cur, targetZoomDist, 1 - Math.exp(-dt * 8.0));
          camera.position.setLength(next);
          if (Math.abs(next - targetZoomDist) < 0.005) {
            camera.position.setLength(targetZoomDist);
            targetZoomDist = null;
          }
        }
        if (dataRef.current.autoSpin && !reducedMotion) {
          const angle = dt * 0.045;
          const x = camera.position.x;
          const z = camera.position.z;
          camera.position.x = x * Math.cos(angle) - z * Math.sin(angle);
          camera.position.z = x * Math.sin(angle) + z * Math.cos(angle);
        }
      }

      const camDist = camera.position.length();
      const desiredPinScale = THREE.MathUtils.clamp(
        (camDist / Math.max(1, currentFit * 0.9)) * 0.22,
        0.38,
        1.15
      );
      if (Math.abs(desiredPinScale - currentPinScale) > 0.03) {
        currentPinScale = desiredPinScale;
        rebuildPins(
          dataRef.current.pinnedBusinesses,
          currentPinScale,
          dataRef.current.selected?.id,
          dataRef.current.hovered?.id
        );
      }

      const sel = dataRef.current.selected;
      if (sel) {
        selRing.visible = true;
        latLonToVec3(sel._pinLat, sel._pinLon, GLOBE_RADIUS + 0.0045, selRing.position);
        _vecB.copy(selRing.position).normalize();
        selRing.quaternion.setFromUnitVectors(_vecZ, _vecB);
        const wave = (elapsedSec * 0.85) % 1;
        const pulse = (0.85 + wave * 1.25) * Math.max(0.55, currentPinScale * 1.05);
        selRing.scale.set(pulse, pulse, pulse);
        selRingMat.opacity = (1 - wave) * 0.9;
      } else {
        selRing.visible = false;
      }

      controls.update();
      renderer.render(scene, camera);
      updateProjectedPins();

      if (isSoftwareGl) {
        frameId = window.setTimeout(tick, 110);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    if (!isSoftwareGl) renderer.compile(scene, camera);
    tick();

    // Seamlessly swap in crisp 50m coastlines + US state borders once background chunk arrives
    let upgradeTimer = window.setTimeout(() => {
      loadHdEarthColorCanvas().then((hd) => {
        if (disposed || !hd || hd === initialColor) return;
        const hdTex = new THREE.CanvasTexture(hd);
        hdTex.colorSpace = THREE.SRGBColorSpace;
        hdTex.anisotropy = maxAniso;
        const oldTex = colorTex;
        colorTex = hdTex;
        earthMat.map = hdTex;
        earthMat.needsUpdate = true;
        oldTex.dispose();
      });
    }, 60);

    return () => {
      disposed = true;
      clearTimeout(upgradeTimer);
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.dispose();
      earthGeo.dispose();
      earthMat.dispose();
      cloudGeo.dispose();
      cloudMat.dispose();
      brassRingGeo.dispose();
      brassRingMat.dispose();
      eqRingGeo.dispose();
      eqRingMat.dispose();
      haloGeo.dispose();
      haloMat.dispose();
      starGeo.dispose();
      starMat.dispose();
      selRingGeo.dispose();
      selRingMat.dispose();
      pinBaseGeo.dispose();
      pinStemGeo.dispose();
      pinHeadGeo.dispose();
      pinBaseMat.dispose();
      pinStemMat.dispose();
      pinHeadMat.dispose();
      colorTex.dispose();
      roughTex.dispose();
      bumpTex.dispose();
      cloudTex.dispose();
      envTex?.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      pinLayer.innerHTML = "";
    };
  }, [mode]);

  useEffect(() => {
    controlsApiRef.current.syncSceneData?.(
      pinnedBusinesses,
      selected?.id || null,
      hovered?.id || null
    );
    if (selected && !pinnedBusinesses.some((b) => b.id === selected.id)) {
      setSelected(null);
    }
  }, [pinnedBusinesses, selected, hovered]);

  const activeLabel = hovered || selected;

  const focusBusiness = (b) => {
    const wasListOnly = mobileTab === "list";
    if (wasListOnly) setMobileTab("split");
    setSelected(b);
    controlsApiRef.current.focusPin?.(b);
  };

  return (
    <section
      className={`atlas-page mobile-${mobileTab}`}
      aria-label="Antique brass globe business locator"
    >
      {/* Band 1: Clean single-row header toolbar */}
      <header className="atlas-topbar">
        <div className="atlas-title-block">
          <h1>{areaCenter.label}</h1>
          <p>
            {pinnedBusinesses.length} location{pinnedBusinesses.length === 1 ? "" : "s"}
            {activeCategoryLabel ? ` · ${activeCategoryLabel}` : ""}
          </p>
        </div>

        <div className="globe-legend" aria-label="Pin colors">
          <span>
            <i className="dot dot-gold" />
            Priority
          </span>
          <span>
            <i className="dot dot-crimson" />
            No site
          </span>
          <span>
            <i className="dot dot-sapphire" />
            Other
          </span>
        </div>

        <div className="atlas-controls">
          <div className="atlas-mode-seg" role="group" aria-label="Map style">
            <button
              type="button"
              className={mode === "3d" ? "active" : ""}
              onClick={() => setMode("3d")}
            >
              3D Globe
            </button>
            <button
              type="button"
              className={mode === "2d" ? "active" : ""}
              onClick={() => setMode("2d")}
            >
              2D Atlas
            </button>
          </div>
          <button
            type="button"
            className="secondary atlas-action-btn"
            onClick={() => controlsApiRef.current.focusArea()}
          >
            Fit area
          </button>
          <button
            type="button"
            className="secondary atlas-action-btn"
            onClick={() => controlsApiRef.current.focusGlobal()}
          >
            World
          </button>
          {mode === "3d" && (
            <button
              type="button"
              className="secondary atlas-action-btn"
              onClick={() => setAutoSpin((s) => !s)}
            >
              {autoSpin ? "Pause" : "Spin"}
            </button>
          )}
        </div>
      </header>

      {/* Mobile-only layout switch */}
      <div className="atlas-mobile-switch" role="tablist" aria-label="Map layout">
        <button
          type="button"
          className={mobileTab === "split" ? "active" : ""}
          onClick={() => setMobileTab("split")}
        >
          Split
        </button>
        <button
          type="button"
          className={mobileTab === "map" ? "active" : ""}
          onClick={() => setMobileTab("map")}
        >
          {mode === "3d" ? "Globe" : "Atlas"}
        </button>
        <button
          type="button"
          className={mobileTab === "list" ? "active" : ""}
          onClick={() => setMobileTab("list")}
        >
          List ({pinnedBusinesses.length})
        </button>
      </div>

      {/* Band 2: Bright Horizons-inspired split locator (scrollable numbered cards + vintage globe/atlas) */}
      <div className="atlas-body">
        <aside className="atlas-sidebar" aria-label="Business locations">
          <div className="atlas-sidebar-head">
            <div className="atlas-search-wrap">
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name, street, or city…"
                aria-label="Filter mapped locations"
              />
              {query && (
                <button
                  type="button"
                  className="atlas-clear-btn"
                  aria-label="Clear filter"
                  onClick={() => setQuery("")}
                >
                  ×
                </button>
              )}
            </div>

            <div className="atlas-filter-row" role="group" aria-label="Filter by status">
              <button
                type="button"
                className={statusFilter === "all" ? "active" : ""}
                onClick={() => setStatusFilter("all")}
              >
                All ({counts.all})
              </button>
              <button
                type="button"
                className={statusFilter === "priority" ? "active" : ""}
                onClick={() => setStatusFilter("priority")}
              >
                Priority ({counts.priority})
              </button>
              <button
                type="button"
                className={statusFilter === "no_website" ? "active" : ""}
                onClick={() => setStatusFilter("no_website")}
              >
                No site ({counts.noSite})
              </button>
            </div>
          </div>

          <div className="atlas-list">
            {pinnedBusinesses.length === 0 ? (
              <div className="atlas-empty">
                <p>
                  {allPinned.length === 0
                    ? "No mapped locations yet. Run a discovery job on the Dashboard first."
                    : "No locations match your current filter."}
                </p>
                {allPinned.length > 0 && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setQuery("");
                      setStatusFilter("all");
                    }}
                  >
                    Reset filters
                  </button>
                )}
              </div>
            ) : (
              pinnedBusinesses.map((b) => {
                const isSel = selected?.id === b.id;
                const isHov = hovered?.id === b.id;
                const phone = formatPhone(b);
                const href = siteHref(b.website);
                const address = [b.address, b.city, b.region].filter(Boolean).join(", ");
                const distLabel =
                  b.distance_miles != null && b.search_distance_origin
                    ? `${b.distance_miles} mi`
                    : null;

                return (
                  <div
                    key={b.id}
                    ref={(node) => {
                      if (node) cardRefs.current.set(b.id, node);
                      else cardRefs.current.delete(b.id);
                    }}
                    className={`atlas-card${isSel ? " active" : ""}${isHov ? " hovered" : ""}`}
                    onMouseEnter={() => setHovered(b)}
                    onMouseLeave={() => setHovered((cur) => (cur?.id === b.id ? null : cur))}
                  >
                    <button
                      type="button"
                      className="atlas-card-main"
                      onClick={() => focusBusiness(b)}
                    >
                      <span
                        className="atlas-card-num"
                        style={{ background: pinHex(b) }}
                        aria-hidden="true"
                      >
                        {b._index}
                      </span>
                      <span className="atlas-card-content">
                        <strong>{b.name}</strong>
                        <span className="atlas-card-addr">
                          {address || b.country || "Location pinned"}
                        </span>
                        <span className="atlas-card-meta">
                          {formatStatus(b.category)} · {formatStatus(b.website_status)}
                          {distLabel ? ` · ${distLabel}` : ""}
                        </span>
                      </span>
                    </button>

                    {(isSel || phone || href) && (
                      <div className="atlas-card-actions">
                        {phone ? (
                          <a href={`tel:${phone}`} className="atlas-card-link">
                            {phone}
                          </a>
                        ) : (
                          <span className="atlas-card-muted">No phone listed</span>
                        )}
                        {href && (
                          <a
                            href={href}
                            target="_blank"
                            rel="noreferrer"
                            className="atlas-card-link"
                          >
                            Website
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>

        <div className="globe-stage">
          {mode === "3d" ? (
            <>
              <div ref={mountRef} className="globe-canvas-mount" />
              <div ref={pinLayerRef} className="atlas-pin-layer" />
              <div ref={labelRef} className="pin-float-label" style={{ opacity: 0 }}>
                <strong>
                  {activeLabel ? `${activeLabel._index}. ${activeLabel.name}` : ""}
                </strong>
                {activeLabel?.city ? <span>{activeLabel.city}</span> : null}
              </div>
            </>
          ) : (
            <VintageMap2D
              pinnedBusinesses={pinnedBusinesses}
              selected={selected}
              hovered={hovered}
              onSelect={setSelected}
              onHover={setHovered}
              onScrollCard={scrollCardIntoView}
              apiRef={controlsApiRef}
              resetKey={`${lastJob?.id || "none"}:${statusFilter}`}
            />
          )}

          {/* Selected pin detail card (no backdrop-filter over WebGL) */}
          {selected && (
            <aside className="pin-card" aria-label="Selected business pin">
              <div className="pin-card-head">
                <div className="pin-card-title-row">
                  <span
                    className="atlas-card-num small"
                    style={{ background: pinHex(selected) }}
                  >
                    {selected._index}
                  </span>
                  <h3>{selected.name}</h3>
                </div>
                <button
                  type="button"
                  className="secondary pin-card-close"
                  onClick={() => setSelected(null)}
                  aria-label="Close pin details"
                >
                  ×
                </button>
              </div>
              <p className="pin-card-cat">
                {formatStatus(selected.category)} · {formatStatus(selected.website_status)}
              </p>
              <p className="pin-card-address">
                {[selected.address, selected.city, selected.region, selected.country]
                  .filter(Boolean)
                  .join(", ") || "Address unavailable"}
              </p>
              <p className="pin-card-meta">
                {Number(selected.latitude).toFixed(4)}, {Number(selected.longitude).toFixed(4)}
                {selected.distance_miles != null && selected.search_distance_origin
                  ? ` · ${selected.distance_miles} mi from ${selected.search_distance_origin}`
                  : ""}
              </p>
              <div className="pin-card-links">
                {formatPhone(selected) && (
                  <a className="pin-card-phone" href={`tel:${formatPhone(selected)}`}>
                    {formatPhone(selected)}
                  </a>
                )}
                {siteHref(selected.website) && (
                  <a
                    className="pin-card-phone"
                    href={siteHref(selected.website)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Visit website
                  </a>
                )}
              </div>
            </aside>
          )}

          {/* Crisp bottom-right zoom controls tucked cleanly out of the way */}
          <div className="atlas-zoom-stack" aria-label="Map zoom controls">
            <button
              type="button"
              className="secondary"
              aria-label="Zoom in"
              onClick={() => controlsApiRef.current.zoomBy(0.74)}
            >
              +
            </button>
            <button
              type="button"
              className="secondary"
              aria-label="Zoom out"
              onClick={() => controlsApiRef.current.zoomBy(1.34)}
            >
              −
            </button>
            <button
              type="button"
              className="secondary"
              aria-label="Fit all pins"
              title="Fit area"
              onClick={() => controlsApiRef.current.focusArea()}
            >
              ◎
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
