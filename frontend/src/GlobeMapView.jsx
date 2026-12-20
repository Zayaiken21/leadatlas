import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { createEarthTextures, latToY, lonToX, TEX_H, TEX_W } from "./worldMapData.js";
import StreetLocatorMap from "./StreetLocatorMap.jsx";

const GLOBE_RADIUS = 1.65;
const BASE_GLOBAL_DISTANCE = 5.05;
const BASE_AREA_DISTANCE = 2.65;
const BASE_PIN_DISTANCE = 2.02;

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
  return Math.min(2.35, 1.12 / Math.max(aspect, 0.42));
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
  if (span <= 0.45) return 2.3;
  if (span <= 2.2) return BASE_AREA_DISTANCE;
  if (span <= 8) return 3.2;
  if (span <= 20) return 3.9;
  if (span <= 42) return 4.65;
  return BASE_GLOBAL_DISTANCE;
}

function pinHex(b) {
  if (Number(b.opportunity_score) >= 75) return "#d97706"; // Antique burnished gold
  if (b.website_status === "no_website") return "#dc2626"; // Vintage crimson wax seal
  return "#1d4ed8"; // Classic royal sapphire
}

function pinInt(b) {
  if (Number(b.opportunity_score) >= 75) return 0xf59e0b;
  if (b.website_status === "no_website") return 0xdc2626;
  return 0x1d4ed8;
}

// Interactive 2D vintage illustrated atlas map using the exact same 1900s artwork
function VintageMap2D({ pinnedBusinesses, selected, onSelect, apiRef }) {
  const canvasRef = useRef(null);
  const viewRef = useRef({ cx: TEX_W * 0.5, cy: TEX_H * 0.5, zoom: 1.0 });
  const dragRef = useRef({ active: false, lastX: 0, lastY: 0, moved: false });
  const [hoverId, setHoverId] = useState(null);

  const fitToPins = (pins) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = canvas.clientWidth || 320;
    const h = canvas.clientHeight || 320;
    if (!pins || pins.length === 0) {
      viewRef.current = { cx: TEX_W * 0.5, cy: TEX_H * 0.5, zoom: Math.max(w / TEX_W, h / TEX_H) };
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
    const spanX = Math.max(24, maxX - minX);
    const spanY = Math.max(18, maxY - minY);
    const pad = 0.62;
    const zoom = THREE.MathUtils.clamp(
      Math.min((w * pad) / spanX, (h * pad) / spanY),
      Math.max(w / TEX_W, h / TEX_H),
      26
    );
    viewRef.current = { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, zoom };
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    const { colorCanvas } = createEarthTextures();
    let raf = 0;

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
      v.zoom = THREE.MathUtils.clamp(v.zoom, minZoom, 32);
      const halfTexW = (w / 2) / v.zoom;
      const halfTexH = (h / 2) / v.zoom;
      v.cx = THREE.MathUtils.clamp(v.cx, halfTexW, TEX_W - halfTexW);
      v.cy = THREE.MathUtils.clamp(v.cy, halfTexH, TEX_H - halfTexH);

      ctx.fillStyle = "#10283d";
      ctx.fillRect(0, 0, w, h);

      ctx.drawImage(
        colorCanvas,
        w / 2 - v.cx * v.zoom,
        h / 2 - v.cy * v.zoom,
        TEX_W * v.zoom,
        TEX_H * v.zoom
      );

      // Subtle antique brass vignette frame around the 2D atlas map
      const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.72);
      vig.addColorStop(0, "rgba(0,0,0,0)");
      vig.addColorStop(1, "rgba(10, 18, 30, 0.42)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);

      // Bold unmistakable 1900s cartographic push-pins
      for (const b of pinnedBusinesses) {
        const sx = w / 2 + (lonToX(b._pinLon) - v.cx) * v.zoom;
        const sy = h / 2 + (latToY(b._pinLat) - v.cy) * v.zoom;
        if (sx < -24 || sx > w + 24 || sy < -24 || sy > h + 24) continue;
        const isSel = selected?.id === b.id;
        const isHov = hoverId === b.id;
        const r = isSel ? 9 : isHov ? 8 : 6.5;

        // Ground shadow
        ctx.fillStyle = "rgba(18, 12, 6, 0.42)";
        ctx.beginPath();
        ctx.ellipse(sx, sy + 2, r * 0.85, r * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();

        // Short brass pin needle
        ctx.strokeStyle = "#d4a84f";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx, sy + 1);
        ctx.lineTo(sx, sy - r * 1.45);
        ctx.stroke();

        // Bold glossy enamel push-pin head
        const hy = sy - r * 1.75;
        ctx.fillStyle = isSel ? "#fef08a" : pinHex(b);
        ctx.beginPath();
        ctx.arc(sx, hy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = isSel ? 2.4 : 1.7;
        ctx.strokeStyle = "#fff8eb";
        ctx.stroke();

        // Tiny specular highlight dot
        ctx.fillStyle = "rgba(255, 255, 255, 0.62)";
        ctx.beginPath();
        ctx.arc(sx - r * 0.3, hy - r * 0.3, r * 0.25, 0, Math.PI * 2);
        ctx.fill();

        // Clean label for hovered or selected pin
        if (isSel || isHov) {
          const label = b.name.length > 26 ? `${b.name.slice(0, 25)}…` : b.name;
          ctx.font = '700 12px Georgia, "Times New Roman", serif';
          const tw = ctx.measureText(label).width;
          const bx = THREE.MathUtils.clamp(sx - tw / 2 - 8, 8, w - tw - 24);
          const by = Math.max(8, hy - r - 28);
          ctx.fillStyle = "rgba(19, 27, 42, 0.92)";
          ctx.strokeStyle = "rgba(212, 168, 79, 0.85)";
          ctx.lineWidth = 1;
          ctx.fillRect(bx, by, tw + 16, 22);
          ctx.strokeRect(bx, by, tw + 16, 22);
          ctx.fillStyle = "#fef6e4";
          ctx.textBaseline = "middle";
          ctx.fillText(label, bx + 8, by + 11);
        }
      }
    };

    fitToPins(pinnedBusinesses);
    draw();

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
        viewRef.current = { cx: TEX_W * 0.5, cy: TEX_H * 0.5, zoom: Math.max(w / TEX_W, h / TEX_H) };
        draw();
      },
      focusPin: (b) => {
        onSelect(b);
        const v = viewRef.current;
        v.cx = lonToX(b._pinLon);
        v.cy = latToY(b._pinLat);
        v.zoom = Math.max(v.zoom, 8);
        draw();
      },
      zoomBy: (factor) => {
        viewRef.current.zoom /= factor;
        draw();
      },
    };

    const pickPin = (clientX, clientY) => {
      const rect = canvas.getBoundingClientRect();
      const mx = clientX - rect.left;
      const my = clientY - rect.top;
      const v = viewRef.current;
      let best = null;
      let bestD = 18;
      for (const b of pinnedBusinesses) {
        const sx = rect.width / 2 + (lonToX(b._pinLon) - v.cx) * v.zoom;
        const sy = rect.height / 2 + (latToY(b._pinLat) - v.cy) * v.zoom - 10;
        const d = Math.hypot(mx - sx, my - sy);
        if (d < bestD) {
          bestD = d;
          best = b;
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
        const hit = pickPin(e.clientX, e.clientY);
        canvas.style.cursor = hit ? "pointer" : "grab";
        setHoverId(hit?.id || null);
        draw();
      }
    };
    const onUp = (e) => {
      const wasDrag = dragRef.current.moved;
      dragRef.current.active = false;
      if (!wasDrag) {
        const hit = pickPin(e.clientX, e.clientY);
        if (hit) {
          onSelect(hit);
          draw();
        }
      }
    };
    const onWheel = (e) => {
      e.preventDefault();
      viewRef.current.zoom *= e.deltaY < 0 ? 1.18 : 0.85;
      draw();
    };

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [pinnedBusinesses, selected?.id, hoverId]);

  return <canvas ref={canvasRef} className="vintage-2d-canvas" />;
}

export default function GlobeMapView({
  businesses = [],
  lastJob = null,
  activeCategoryLabel = "",
}) {
  const mountRef = useRef(null);
  const labelRef = useRef(null);
  const [mode, setMode] = useState("street");
  const [selected, setSelected] = useState(null);
  const [hovered, setHovered] = useState(null);
  const [autoSpin, setAutoSpin] = useState(true);

  const pinnedBusinesses = useMemo(() => {
    const valid = businesses.filter(
      (b) => Number.isFinite(Number(b.latitude)) && Number.isFinite(Number(b.longitude))
    );
    const counts = new Map();
    return valid.map((b) => {
      const lat = Number(b.latitude);
      const lon = Number(b.longitude);
      const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
      const seen = counts.get(key) || 0;
      counts.set(key, seen + 1);
      if (seen === 0) return { ...b, _pinLat: lat, _pinLon: lon };
      const angle = seen * 2.39996;
      const offset = 0.0022 * Math.sqrt(seen);
      return {
        ...b,
        _pinLat: lat + Math.sin(angle) * offset,
        _pinLon: lon + Math.cos(angle) * offset,
      };
    });
  }, [businesses]);

  const areaCenter = useMemo(() => {
    if (pinnedBusinesses.length > 0) {
      const avgLat =
        pinnedBusinesses.reduce((sum, b) => sum + b._pinLat, 0) / pinnedBusinesses.length;
      const avgLon =
        pinnedBusinesses.reduce((sum, b) => sum + b._pinLon, 0) / pinnedBusinesses.length;
      return {
        lat: avgLat,
        lon: avgLon,
        label: lastJob?.resolved_area_name || pinnedBusinesses[0].city || "Discovered area",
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
    zoomBy: () => {},
    syncSceneData: () => {},
  });

  useEffect(() => {
    if (mode !== "3d") return undefined;
    const container = mountRef.current;
    if (!container) return undefined;

    const isSoftwareGl = detectSoftwareGl();
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const scene = new THREE.Scene();

    const width = Math.max(container.clientWidth, 240);
    const height = Math.max(container.clientHeight, 240);
    let currentFit = getAspectFit(width / height);

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.05, 120);
    latLonToVec3(
      areaCenter.lat + 12,
      areaCenter.lon - 58,
      BASE_GLOBAL_DISTANCE * currentFit * 1.06,
      camera.position
    );

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x030714, 0);
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.touchAction = "none";
    container.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    // Warm antique gallery lighting balanced with subtle royal-blue studio rim
    const hemi = new THREE.HemisphereLight(0xfff4d9, 0x0c1e3e, 1.15);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff2d1, 2.05);
    keyLight.position.set(5.2, 4.0, 5.4);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x60a5fa, 1.15);
    rimLight.position.set(-5.0, 2.0, -4.6);
    scene.add(rimLight);

    const maxAniso = renderer.capabilities.getMaxAnisotropy?.() || 4;
    const { colorCanvas, roughCanvas, bumpCanvas, cloudCanvas } = createEarthTextures();

    const colorTex = new THREE.CanvasTexture(colorCanvas);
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

    // Sculpted 1900s antique parchment & Prussian-blue Earth sphere
    const earthGeo = new THREE.SphereGeometry(GLOBE_RADIUS, 96, 68);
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

    // Delicate slow-drifting antique ivory cloud wisps (very subtle so artwork & pins stay crisp)
    const cloudGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.01, 64, 48);
    const cloudMat = new THREE.MeshStandardMaterial({
      map: cloudTex,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      roughness: 1.0,
      metalness: 0.0,
    });
    const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    globeGroup.add(cloudMesh);

    // Iconic 1900s brushed antique brass meridian cradle arc framing the rotating globe
    const brassRingGeo = new THREE.TorusGeometry(GLOBE_RADIUS * 1.085, 0.016, 16, 128);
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

    // Fine engraved antique brass equatorial vernier accent ring
    const eqRingGeo = new THREE.TorusGeometry(GLOBE_RADIUS * 1.085, 0.0055, 10, 128);
    const eqRingMat = new THREE.MeshStandardMaterial({
      color: 0xe3c072,
      metalness: 0.85,
      roughness: 0.3,
    });
    const eqRing = new THREE.Mesh(eqRingGeo, eqRingMat);
    eqRing.rotation.x = Math.PI / 2;
    scene.add(eqRing);

    // Soft warm-gold & royal-blue atmospheric halo behind the brass globe
    const haloGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.19, 48, 36);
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
          gl_FragColor = vec4(uColor * 1.25, rim * 0.38);
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    globeGroup.add(new THREE.Mesh(haloGeo, haloMat));

    // Gentle deep-space starfield
    const starCount = 260;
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
      opacity: 0.45,
      depthWrite: false,
    });
    const stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);

    // Expanding gold pulse ripple under the selected pin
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

    // BOLD, UNMISTAKABLE 1900s enamel & brass map push-pins
    const pinBaseGeo = new THREE.CircleGeometry(0.015, 20);
    pinBaseGeo.rotateX(-Math.PI / 2);
    const pinStemGeo = new THREE.CylinderGeometry(0.0028, 0.0044, 0.088, 10);
    const pinHeadGeo = new THREE.SphereGeometry(0.024, 18, 14);

    const pinBaseMat = new THREE.MeshBasicMaterial({
      color: 0x1a120a,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const pinStemMat = new THREE.MeshStandardMaterial({
      color: 0xe6bf6e, // Vintage brass needle
      metalness: 0.88,
      roughness: 0.24,
    });
    const pinHeadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.18,
      metalness: 0.12,
      emissive: new THREE.Color(0x2a1b0e),
      emissiveIntensity: 0.2,
    });

    const MAX_PINS = 500;
    const baseMesh = new THREE.InstancedMesh(pinBaseGeo, pinBaseMat, MAX_PINS);
    const stemMesh = new THREE.InstancedMesh(pinStemGeo, pinStemMat, MAX_PINS);
    const headMesh = new THREE.InstancedMesh(pinHeadGeo, pinHeadMat, MAX_PINS);
    headMesh.layers.enable(1);
    baseMesh.frustumCulled = false;
    stemMesh.frustumCulled = false;
    headMesh.frustumCulled = false;
    globeGroup.add(baseMesh, stemMesh, headMesh);

    let currentPinScale = 1.0;

    function rebuildPins(items, pinScale = 1.0, selectedId = null, hoveredId = null) {
      const count = Math.min(items.length, MAX_PINS);
      baseMesh.count = count;
      stemMesh.count = count;
      headMesh.count = count;
      const stemHeight = 0.088 * pinScale;

      for (let i = 0; i < count; i++) {
        const b = items[i];
        const isSel = selectedId && b.id === selectedId;
        const isHov = hoveredId && b.id === hoveredId;
        const emphasis = isSel ? 1.45 : isHov ? 1.24 : 1.0;
        const pScale = pinScale * emphasis;
        const sHeight = stemHeight * emphasis;

        latLonToVec3(b._pinLat, b._pinLon, GLOBE_RADIUS + 0.0025, _vecA);
        _vecB.copy(_vecA).normalize();
        _quat.setFromUnitVectors(_vecUp, _vecB);

        _scale.set(pScale, pScale, pScale);
        _mat.compose(_vecA, _quat, _scale);
        baseMesh.setMatrixAt(i, _mat);

        _vecA.copy(_vecB).multiplyScalar(GLOBE_RADIUS + sHeight * 0.5 + 0.0025);
        _scale.set(pScale, pScale, pScale);
        _mat.compose(_vecA, _quat, _scale);
        stemMesh.setMatrixAt(i, _mat);

        const isHigh = Number(b.opportunity_score) >= 75;
        const headFactor = (isHigh ? 1.16 : 1.0) * pScale;
        _vecA.copy(_vecB).multiplyScalar(GLOBE_RADIUS + sHeight + 0.012 * pScale);
        _scale.set(headFactor, headFactor, headFactor);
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

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.rotateSpeed = 0.55;
    controls.zoomSpeed = 0.85;

    function updateDistanceLimits() {
      currentFit = getAspectFit(camera.aspect);
      controls.minDistance = 1.92;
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

    const startCameraTransition = (lat, lon, baseDist, spinOffset = 0, duration = 1.45) => {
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
      -0.42,
      1.6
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
        startCameraTransition(c.lat, c.lon, c.distance || BASE_AREA_DISTANCE, -0.2, 1.2);
      },
      focusGlobal: () => {
        const c = dataRef.current.areaCenter;
        startCameraTransition(
          Math.max(-35, Math.min(45, c.lat * 0.4 + 10)),
          c.lon,
          BASE_GLOBAL_DISTANCE,
          0.16,
          1.2
        );
      },
      focusPin: (b) => {
        setAutoSpin(false);
        setSelected(b);
        startCameraTransition(b._pinLat, b._pinLon, BASE_PIN_DISTANCE, 0, 0.95);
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

    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;
    let lastHoverTime = 0;

    const pickPin = (clientX, clientY) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObject(headMesh, false);
      if (hits.length > 0 && hits[0].instanceId !== undefined) {
        return dataRef.current.pinnedBusinesses[hits[0].instanceId] || null;
      }
      return null;
    };

    const onPointerDown = (e) => {
      downX = e.clientX;
      downY = e.clientY;
    };
    const onPointerUp = (e) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const biz = pickPin(e.clientX, e.clientY);
      if (biz) controlsApiRef.current.focusPin(biz);
    };
    const onPointerMove = (e) => {
      const now = performance.now();
      if (now - lastHoverTime < 45) return;
      lastHoverTime = now;
      const biz = pickPin(e.clientX, e.clientY);
      renderer.domElement.style.cursor = biz ? "pointer" : "grab";
      if ((biz?.id || null) !== (dataRef.current.hovered?.id || null)) {
        setHovered(biz);
      }
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointermove", onPointerMove);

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

    function updateFloatingLabel() {
      const el = labelRef.current;
      if (!el) return;
      const active = dataRef.current.hovered || dataRef.current.selected;
      if (!active) {
        el.style.opacity = "0";
        return;
      }
      latLonToVec3(active._pinLat, active._pinLon, GLOBE_RADIUS + 0.115 * currentPinScale, _vecProj);
      _vecA.copy(_vecProj).normalize();
      _vecB.copy(camera.position).normalize();
      if (_vecB.dot(_vecA) < 0.16) {
        el.style.opacity = "0";
        return;
      }
      _vecProj.project(camera);
      const x = (_vecProj.x * 0.5 + 0.5) * container.clientWidth;
      const y = (-_vecProj.y * 0.5 + 0.5) * container.clientHeight;
      const clampedX = THREE.MathUtils.clamp(x, 76, container.clientWidth - 76);
      const clampedY = THREE.MathUtils.clamp(y, 44, container.clientHeight - 24);
      el.style.opacity = "1";
      el.style.transform = `translate(-50%, -115%) translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0)`;
    }

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      const elapsedSec = now * 0.001;

      cloudMesh.rotation.y += dt * 0.012;
      stars.rotation.y += dt * 0.003;
      keyLight.position.x = 5.2 + Math.sin(elapsedSec * 0.2) * 0.85;
      keyLight.position.y = 3.8 + Math.cos(elapsedSec * 0.16) * 0.45;
      starMat.opacity = 0.42 + 0.1 * Math.sin(elapsedSec * 0.85);

      if (transition) {
        transition.elapsed += dt;
        const rawT = Math.min(1, transition.elapsed / transition.duration);
        const ease = 1 - Math.pow(1 - rawT, 3);
        const sweep = (1 - ease) * transition.spinOffset * 52;
        latLonToVec3(transition.targetLat, transition.targetLon + sweep, 1, _camGoal);
        const dist = THREE.MathUtils.lerp(transition.startDist, transition.targetDist, ease);
        _camGoal.multiplyScalar(dist);
        camera.position.lerp(_camGoal, 1 - Math.exp(-dt * 5.2));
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
          const angle = dt * 0.055;
          const x = camera.position.x;
          const z = camera.position.z;
          camera.position.x = x * Math.cos(angle) - z * Math.sin(angle);
          camera.position.z = x * Math.sin(angle) + z * Math.cos(angle);
        }
      }

      // Proportional screen-size pin scaling so pins stay bold & clearly visible on countries AND cities
      const camDist = camera.position.length();
      const desiredPinScale = THREE.MathUtils.clamp((camDist / Math.max(1, currentFit * 0.9)) * 0.24, 0.42, 1.32);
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
        selRingMat.opacity = (1 - wave) * 0.92;
      } else {
        selRing.visible = false;
      }

      controls.update();
      renderer.render(scene, camera);
      updateFloatingLabel();

      if (isSoftwareGl) {
        frameId = window.setTimeout(tick, 120);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    if (!isSoftwareGl) renderer.compile(scene, camera);
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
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
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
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

  if (mode === "street") {
    return (
      <StreetLocatorMap
        businesses={businesses}
        lastJob={lastJob}
        activeCategoryLabel={activeCategoryLabel}
        onOpenGlobe={() => setMode("3d")}
      />
    );
  }

  return (
    <section className="globe-page" aria-label="Vintage atlas map view">
      {/* Band 1: Compact non-overlapping top header */}
      <header className="globe-top-strip">
        <div className="globe-title-block">
          <h1>{areaCenter.label}</h1>
          <p>
            {pinnedBusinesses.length} pin{pinnedBusinesses.length === 1 ? "" : "s"}
            {activeCategoryLabel ? ` · ${activeCategoryLabel}` : ""}
          </p>
        </div>
        <div className="globe-legend" aria-label="Pin colors">
          <span><i className="dot dot-gold" />Priority</span>
          <span><i className="dot dot-crimson" />No site</span>
          <span><i className="dot dot-sapphire" />Other</span>
        </div>
      </header>

      {/* Band 2: Dedicated full-fit canvas stage (never overlapped by header or dock) */}
      <div className="globe-stage">
        {mode === "3d" ? (
          <>
            <div ref={mountRef} className="globe-canvas-mount" />
            <div ref={labelRef} className="pin-float-label" style={{ opacity: 0 }}>
              <strong>{activeLabel?.name}</strong>
              {activeLabel?.city ? <span>{activeLabel.city}</span> : null}
            </div>
          </>
        ) : (
          <VintageMap2D
            pinnedBusinesses={pinnedBusinesses}
            selected={selected}
            onSelect={setSelected}
            apiRef={controlsApiRef}
          />
        )}

        {selected && (
          <aside className="pin-card" aria-label="Selected business pin">
            <div className="pin-card-head">
              <h3>{selected.name}</h3>
              <button
                type="button"
                className="secondary pin-card-close"
                onClick={() => setSelected(null)}
                aria-label="Close pin details"
              >
                ×
              </button>
            </div>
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
            {selected.phone && (
              <a className="pin-card-phone" href={`tel:${selected.phone}`}>
                {selected.phone}
              </a>
            )}
          </aside>
        )}
      </div>

      {/* Band 3: Compact non-overlapping bottom dock */}
      <footer className="globe-dock-wrap">
        <div className="globe-dock">
          <div className="globe-dock-btns">
            <button
              type="button"
              onClick={() => setMode("street")}
            >
              Street Map
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => setMode((m) => (m === "3d" ? "2d" : "3d"))}
            >
              {mode === "3d" ? "2D Atlas" : "3D Globe"}
            </button>
            <button type="button" className="secondary" onClick={() => controlsApiRef.current.focusArea()}>
              Area
            </button>
            <button type="button" className="secondary" onClick={() => controlsApiRef.current.focusGlobal()}>
              World
            </button>
            <button
              type="button"
              className="secondary zoom-btn"
              aria-label="Zoom out"
              onClick={() => controlsApiRef.current.zoomBy(1.32)}
            >
              −
            </button>
            <button
              type="button"
              className="secondary zoom-btn"
              aria-label="Zoom in"
              onClick={() => controlsApiRef.current.zoomBy(0.75)}
            >
              +
            </button>
            {mode === "3d" && (
              <button
                type="button"
                className="secondary"
                onClick={() => setAutoSpin((s) => !s)}
              >
                {autoSpin ? "Stop" : "Spin"}
              </button>
            )}
          </div>
          {pinnedBusinesses.length > 0 && (
            <select
              aria-label="Jump to business pin"
              value={selected?.id || ""}
              onChange={(e) => {
                const match = pinnedBusinesses.find((b) => b.id === e.target.value);
                if (match) controlsApiRef.current.focusPin(match);
              }}
            >
              <option value="">Jump to pin…</option>
              {pinnedBusinesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} · {b.city || "—"}
                </option>
              ))}
            </select>
          )}
        </div>
      </footer>
    </section>
  );
}
