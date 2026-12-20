import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { createEarthTextures } from "./worldMapData.js";

const GLOBE_RADIUS = 1.65;
const BASE_GLOBAL_DISTANCE = 4.9;
const BASE_AREA_DISTANCE = 2.55;
const BASE_PIN_DISTANCE = 1.96;

// Reusable module-scope math helpers (zero per-frame allocations)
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

// Automatically pull camera back on portrait mobile screens so the entire Earth fits cleanly
function getAspectFit(aspect) {
  if (!Number.isFinite(aspect) || aspect >= 1) return 1;
  return Math.min(2.35, 1.06 / Math.max(aspect, 0.42));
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
  if (span <= 0.45) return 2.24;
  if (span <= 1.8) return BASE_AREA_DISTANCE;
  if (span <= 7) return 3.05;
  if (span <= 18) return 3.75;
  if (span <= 36) return 4.42;
  return BASE_GLOBAL_DISTANCE;
}

export default function GlobeMapView({
  businesses = [],
  lastJob = null,
  activeCategoryLabel = "",
}) {
  const mountRef = useRef(null);
  const labelRef = useRef(null);
  const [selected, setSelected] = useState(null);
  const [hovered, setHovered] = useState(null);
  // Gentle organic rotation on by default; pauses cleanly when the user interacts or inspects a pin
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
      const offset = 0.0018 * Math.sqrt(seen);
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
    return { lat: 39.5, lon: -98.35, label: "World View", distance: BASE_GLOBAL_DISTANCE };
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
    const container = mountRef.current;
    if (!container) return undefined;

    const isSoftwareGl = detectSoftwareGl();
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const scene = new THREE.Scene();

    const width = Math.max(container.clientWidth, 280);
    const height = Math.max(container.clientHeight, 280);
    let currentFit = getAspectFit(width / height);

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.05, 120);
    // Start slightly pulled back and rotated for a graceful living fly-in
    latLonToVec3(
      areaCenter.lat + 14,
      areaCenter.lon - 65,
      BASE_GLOBAL_DISTANCE * currentFit * 1.08,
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

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    // Sculpted cinematic lighting rig (gently animated sun sweep for living 3D curvature)
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x0b1630, 1.05);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xf8fbff, 2.05);
    keyLight.position.set(5.5, 3.8, 5.2);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.25);
    rimLight.position.set(-5.2, 2.4, -4.6);
    scene.add(rimLight);

    const bounceLight = new THREE.PointLight(0x2563eb, 2.1, 18);
    bounceLight.position.set(2.0, -3.5, 4.0);
    scene.add(bounceLight);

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

    // Tactile sculpted Earth sphere with crisp borders & liquid ocean specular sweep
    const earthGeo = new THREE.SphereGeometry(GLOBE_RADIUS, 96, 68);
    const earthMat = new THREE.MeshPhysicalMaterial({
      map: colorTex,
      roughnessMap: roughTex,
      bumpMap: bumpTex,
      bumpScale: 0.026,
      roughness: 0.72,
      metalness: 0.12,
      clearcoat: isSoftwareGl ? 0 : 0.28,
      clearcoatRoughness: 0.42,
      emissive: new THREE.Color(0x0b2254),
      emissiveIntensity: 0.22,
    });
    globeGroup.add(new THREE.Mesh(earthGeo, earthMat));

    // Delicate, slow-drifting wispy clouds (ultra-light so borders and pins stay 100% crisp)
    const cloudGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.011, 64, 48);
    const cloudMat = new THREE.MeshStandardMaterial({
      map: cloudTex,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      roughness: 1.0,
      metalness: 0.0,
    });
    const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    globeGroup.add(cloudMesh);

    // Living animated atmospheric Fresnel glow + gentle breathing polar aurora shimmer
    const atmosGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.055, 64, 48);
    const atmosMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColorBlue: { value: new THREE.Color(0x2563eb) },
        uColorCyan: { value: new THREE.Color(0x38bdf8) },
        uColorIndigo: { value: new THREE.Color(0x6366f1) },
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = normalize(position);
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColorBlue;
        uniform vec3 uColorCyan;
        uniform vec3 uColorIndigo;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        void main() {
          float rim = pow(max(0.0, 1.0 - max(0.0, dot(vNormal, vViewDir))), 2.95);
          float polar = smoothstep(0.56, 0.94, abs(vLocalPos.y));
          float shimmer = 0.5 + 0.5 * sin(vLocalPos.x * 6.5 + uTime * 0.75) * cos(vLocalPos.z * 6.0 - uTime * 0.55);
          float aurora = polar * smoothstep(0.28, 0.92, shimmer);
          vec3 col = mix(uColorBlue, uColorCyan, clamp(rim * 0.95 + aurora * 0.55, 0.0, 1.0));
          col = mix(col, uColorIndigo, polar * 0.3 * (1.0 - shimmer));
          float alpha = rim * 0.56 + aurora * 0.22;
          gl_FragColor = vec4(col * 1.18, clamp(alpha, 0.0, 0.85));
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const atmosMesh = new THREE.Mesh(atmosGeo, atmosMat);
    atmosMesh.renderOrder = 2;
    globeGroup.add(atmosMesh);

    // Subtle soft royal-blue outer atmospheric halo behind Earth
    const haloGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.18, 48, 36);
    const haloMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0x1d4ed8) },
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
          float rim = pow(max(0.0, dot(vNormal, vViewDir)), 3.4);
          gl_FragColor = vec4(uColor * 1.35, rim * 0.42);
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const haloMesh = new THREE.Mesh(haloGeo, haloMat);
    haloMesh.renderOrder = 1;
    globeGroup.add(haloMesh);

    // Calm slowly twinkling deep-space starfield
    const starCount = 320;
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
      size: 0.038,
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    const stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);

    // Animated expanding ripple ring under the selected pin
    const selRingGeo = new THREE.RingGeometry(0.015, 0.024, 32);
    const selRingMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const selRing = new THREE.Mesh(selRingGeo, selRingMat);
    selRing.visible = false;
    globeGroup.add(selRing);

    // Clean, tactile 3D map pins (flush contact pad + metallic stem + glossy sphere crown)
    const pinBaseGeo = new THREE.CircleGeometry(0.0085, 20);
    pinBaseGeo.rotateX(-Math.PI / 2);
    const pinStemGeo = new THREE.CylinderGeometry(0.0014, 0.0024, 0.044, 10);
    const pinHeadGeo = new THREE.SphereGeometry(0.0115, 16, 12);

    const pinBaseMat = new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const pinStemMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.85,
      roughness: 0.24,
    });
    const pinHeadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.22,
      metalness: 0.18,
      emissive: new THREE.Color(0x1e3a8a),
      emissiveIntensity: 0.18,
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
      const stemHeight = 0.044 * pinScale;

      for (let i = 0; i < count; i++) {
        const b = items[i];
        const isSel = selectedId && b.id === selectedId;
        const isHov = hoveredId && b.id === hoveredId;
        const emphasis = isSel ? 1.48 : isHov ? 1.28 : 1.0;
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

        const isHigh = Number(b.opportunity_score) >= 75;
        const isNoSite = b.website_status === "no_website";
        const headFactor = (isHigh ? 1.15 : 1.0) * pScale;
        _vecA.copy(_vecB).multiplyScalar(GLOBE_RADIUS + sHeight + 0.006 * pScale);
        _scale.set(headFactor, headFactor, headFactor);
        _mat.compose(_vecA, _quat, _scale);
        headMesh.setMatrixAt(i, _mat);

        if (isSel) _color.setHex(0xfef08a);
        else if (isHov) _color.setHex(0xffffff);
        else if (isHigh) _color.setHex(0xf59e0b);
        else if (isNoSite) _color.setHex(0x38bdf8);
        else _color.setHex(0xbfdbfe);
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
      controls.minDistance = 1.78;
      controls.maxDistance = Math.max(6.8, BASE_GLOBAL_DISTANCE * currentFit * 1.45);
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

    // Graceful sweeping fly-in on arrival
    startCameraTransition(
      areaCenter.lat,
      areaCenter.lon,
      areaCenter.distance || BASE_AREA_DISTANCE,
      -0.48,
      1.75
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
        startCameraTransition(c.lat, c.lon, c.distance || BASE_AREA_DISTANCE, -0.22, 1.25);
      },
      focusGlobal: () => {
        const c = dataRef.current.areaCenter;
        startCameraTransition(
          Math.max(-35, Math.min(45, c.lat * 0.4 + 10)),
          c.lon,
          BASE_GLOBAL_DISTANCE,
          0.18,
          1.25
        );
      },
      focusPin: (b) => {
        setAutoSpin(false);
        setSelected(b);
        startCameraTransition(b._pinLat, b._pinLon, BASE_PIN_DISTANCE, 0, 1.0);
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
        const w = Math.max(entry.contentRect.width, 280);
        const h = Math.max(entry.contentRect.height, 280);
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
      latLonToVec3(active._pinLat, active._pinLon, GLOBE_RADIUS + 0.062 * currentPinScale, _vecProj);
      _vecA.copy(_vecProj).normalize();
      _vecB.copy(camera.position).normalize();
      if (_vecB.dot(_vecA) < 0.16) {
        el.style.opacity = "0";
        return;
      }
      _vecProj.project(camera);
      const x = (_vecProj.x * 0.5 + 0.5) * container.clientWidth;
      const y = (-_vecProj.y * 0.5 + 0.5) * container.clientHeight;
      const clampedX = THREE.MathUtils.clamp(x, 80, container.clientWidth - 80);
      const clampedY = THREE.MathUtils.clamp(y, 56, container.clientHeight - 96);
      el.style.opacity = "1";
      el.style.transform = `translate(-50%, -118%) translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0)`;
    }

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      const elapsedSec = now * 0.001;

      // Living atmospheric aurora & slow cloud drift
      atmosMat.uniforms.uTime.value = elapsedSec;
      cloudMesh.rotation.y += dt * 0.014;
      stars.rotation.y += dt * 0.004;

      // Gentle breathing sunlight sweep across oceans
      keyLight.position.x = 5.5 + Math.sin(elapsedSec * 0.22) * 0.9;
      keyLight.position.y = 3.6 + Math.cos(elapsedSec * 0.18) * 0.5;

      // Gentle star twinkle
      starMat.opacity = 0.48 + 0.12 * Math.sin(elapsedSec * 0.9);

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
          const angle = dt * 0.06;
          const x = camera.position.x;
          const z = camera.position.z;
          camera.position.x = x * Math.cos(angle) - z * Math.sin(angle);
          camera.position.z = x * Math.sin(angle) + z * Math.cos(angle);
        }
      }

      const effectiveDist = camera.position.length() / Math.max(1, currentFit * 0.85);
      const desiredPinScale = THREE.MathUtils.clamp((effectiveDist - 1.55) / 2.6, 0.24, 0.92);
      if (Math.abs(desiredPinScale - currentPinScale) > 0.025) {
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
        latLonToVec3(sel._pinLat, sel._pinLon, GLOBE_RADIUS + 0.004, selRing.position);
        _vecB.copy(selRing.position).normalize();
        selRing.quaternion.setFromUnitVectors(_vecZ, _vecB);
        const wave = (elapsedSec * 0.85) % 1;
        const pulse = (0.85 + wave * 1.15) * Math.max(0.45, currentPinScale * 1.15);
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

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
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
      atmosGeo.dispose();
      atmosMat.dispose();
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
  }, []);

  useEffect(() => {
    controlsApiRef.current.syncSceneData(
      pinnedBusinesses,
      selected?.id || null,
      hovered?.id || null
    );
    if (selected && !pinnedBusinesses.some((b) => b.id === selected.id)) {
      setSelected(null);
    }
  }, [pinnedBusinesses, selected, hovered]);

  const activeLabel = hovered || selected;

  return (
    <section className="globe-page" aria-label="3D globe map view">
      <div ref={mountRef} className="globe-canvas-mount" />

      <div ref={labelRef} className="pin-float-label" style={{ opacity: 0 }}>
        <strong>{activeLabel?.name}</strong>
        {activeLabel?.city ? <span>{activeLabel.city}</span> : null}
      </div>

      <div className="globe-title-hud">
        <h1>{areaCenter.label}</h1>
        <p>
          {pinnedBusinesses.length} pin{pinnedBusinesses.length === 1 ? "" : "s"}
          {activeCategoryLabel ? ` · ${activeCategoryLabel}` : ""}
        </p>
        <div className="globe-legend" aria-label="Pin colors">
          <span><i className="dot dot-gold" />Priority</span>
          <span><i className="dot dot-cyan" />No site</span>
          <span><i className="dot dot-ice" />Other</span>
        </div>
      </div>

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
            {selected.distance_miles != null ? ` · ${selected.distance_miles} mi` : ""}
          </p>
          {selected.phone && (
            <a className="pin-card-phone" href={`tel:${selected.phone}`}>
              {selected.phone}
            </a>
          )}
        </aside>
      )}

      <div className="globe-dock-wrap">
        <div className="globe-dock">
          <div className="globe-dock-btns">
            <button type="button" onClick={() => controlsApiRef.current.focusArea()}>
              Area
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => controlsApiRef.current.focusGlobal()}
            >
              Globe
            </button>
            <button
              type="button"
              className="secondary zoom-btn"
              aria-label="Zoom out"
              onClick={() => controlsApiRef.current.zoomBy(1.3)}
            >
              −
            </button>
            <button
              type="button"
              className="secondary zoom-btn"
              aria-label="Zoom in"
              onClick={() => controlsApiRef.current.zoomBy(0.76)}
            >
              +
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => setAutoSpin((s) => !s)}
            >
              {autoSpin ? "Stop" : "Spin"}
            </button>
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
      </div>
    </section>
  );
}
