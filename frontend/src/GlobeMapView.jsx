import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { createEarthTextures } from "./worldMapData.js";

const GLOBE_RADIUS = 1.65;
const BASE_GLOBAL_DISTANCE = 4.95;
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

// Automatically pull camera back on portrait mobile viewports so the full globe fits horizontally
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
  if (span <= 0.45) return 2.22; // Tight city cluster
  if (span <= 1.8) return BASE_AREA_DISTANCE;
  if (span <= 7) return 3.05; // State level
  if (span <= 18) return 3.75; // Multi-state / region
  if (span <= 36) return 4.45; // Country level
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
  const [autoSpin, setAutoSpin] = useState(false);

  // Separate identical building coordinates with a tiny subtle spiral so overlapping pins stay clickable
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
    latLonToVec3(
      areaCenter.lat + 10,
      areaCenter.lon - 38,
      BASE_GLOBAL_DISTANCE * currentFit,
      camera.position
    );

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x030714, 0);
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.touchAction = "none";
    container.appendChild(renderer.domElement);

    // Subtle balanced environment lighting so globe feels cleanly 3D without glare
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x0b1630, 1.15);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xf8fafc, 1.75);
    keyLight.position.set(5.5, 4.0, 5.2);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.95);
    rimLight.position.set(-5.0, 2.2, -4.5);
    scene.add(rimLight);

    // Crisp Natural Earth + US states textures
    const maxAniso = renderer.capabilities.getMaxAnisotropy?.() || 4;
    const { colorCanvas, roughCanvas, bumpCanvas } = createEarthTextures();

    const colorTex = new THREE.CanvasTexture(colorCanvas);
    colorTex.colorSpace = THREE.SRGBColorSpace;
    colorTex.anisotropy = maxAniso;

    const roughTex = new THREE.CanvasTexture(roughCanvas);
    roughTex.colorSpace = THREE.NoColorSpace;
    roughTex.anisotropy = maxAniso;

    const bumpTex = new THREE.CanvasTexture(bumpCanvas);
    bumpTex.colorSpace = THREE.NoColorSpace;
    bumpTex.anisotropy = maxAniso;

    const globeGroup = new THREE.Group();
    scene.add(globeGroup);

    // Sculpted satin Earth sphere — razor sharp continents, calm royal-navy color, zero haze
    const earthGeo = new THREE.SphereGeometry(GLOBE_RADIUS, 96, 68);
    const earthMat = new THREE.MeshPhysicalMaterial({
      map: colorTex,
      roughnessMap: roughTex,
      bumpMap: bumpTex,
      bumpScale: 0.022,
      roughness: 0.78,
      metalness: 0.08,
      clearcoat: isSoftwareGl ? 0 : 0.14,
      clearcoatRoughness: 0.58,
      emissive: new THREE.Color(0x0a1c42),
      emissiveIntensity: 0.18,
    });
    globeGroup.add(new THREE.Mesh(earthGeo, earthMat));

    // Gentle, thin royal-blue atmospheric Fresnel rim (easy on the eyes)
    const atmosGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.045, 64, 48);
    const atmosMat = new THREE.ShaderMaterial({
      uniforms: {
        uColorOuter: { value: new THREE.Color(0x3b82f6) },
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uColorOuter;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
          float rim = pow(max(0.0, 1.0 - max(0.0, dot(vNormal, vViewDir))), 3.4);
          gl_FragColor = vec4(uColorOuter * 1.15, rim * 0.48);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const atmosMesh = new THREE.Mesh(atmosGeo, atmosMat);
    atmosMesh.renderOrder = 2;
    globeGroup.add(atmosMesh);

    // Subtle deep-space starfield (restrained so pins & borders own visual focus)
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
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    scene.add(new THREE.Points(starGeo, starMat));

    // Selected pin gold anchor ring flush on globe surface
    const selRingGeo = new THREE.RingGeometry(0.014, 0.024, 32);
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

    // Clean, solid 3D map pins (flush anchor disk + metallic stem + glossy sphere head)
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
      color: 0xdbeafe,
      metalness: 0.82,
      roughness: 0.28,
    });
    const pinHeadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.26,
      metalness: 0.16,
      emissive: new THREE.Color(0x0b1630),
      emissiveIntensity: 0.12,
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

    function rebuildPins(items, pinScale = 1.0, selectedId = null) {
      const count = Math.min(items.length, MAX_PINS);
      baseMesh.count = count;
      stemMesh.count = count;
      headMesh.count = count;
      const stemHeight = 0.044 * pinScale;

      for (let i = 0; i < count; i++) {
        const b = items[i];
        const isSel = selectedId && b.id === selectedId;
        const pScale = isSel ? pinScale * 1.45 : pinScale;
        const sHeight = isSel ? stemHeight * 1.45 : stemHeight;

        latLonToVec3(b._pinLat, b._pinLon, GLOBE_RADIUS + 0.002, _vecA);
        _vecB.copy(_vecA).normalize();
        _quat.setFromUnitVectors(_vecUp, _vecB);

        // Dark flush contact pad anchors pin visually onto the exact spot
        _scale.set(pScale, pScale, pScale);
        _mat.compose(_vecA, _quat, _scale);
        baseMesh.setMatrixAt(i, _mat);

        // Brushed tapered stem rising along surface normal
        _vecA.copy(_vecB).multiplyScalar(GLOBE_RADIUS + sHeight * 0.5 + 0.002);
        _scale.set(pScale, pScale, pScale);
        _mat.compose(_vecA, _quat, _scale);
        stemMesh.setMatrixAt(i, _mat);

        // Distinct calm satin sphere head (zero neon blowout)
        const isHigh = Number(b.opportunity_score) >= 75;
        const isNoSite = b.website_status === "no_website";
        const headFactor = (isHigh ? 1.15 : 1.0) * pScale;
        _vecA.copy(_vecB).multiplyScalar(GLOBE_RADIUS + sHeight + 0.006 * pScale);
        _scale.set(headFactor, headFactor, headFactor);
        _mat.compose(_vecA, _quat, _scale);
        headMesh.setMatrixAt(i, _mat);

        if (isSel) _color.setHex(0xfef08a); // Highlighted gold
        else if (isHigh) _color.setHex(0xf59e0b); // Warm amber-gold (high priority)
        else if (isNoSite) _color.setHex(0x38bdf8); // Crisp sky-cyan (no website)
        else _color.setHex(0xbfdbfe); // Soft ice-blue (other)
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
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.52;
    controls.zoomSpeed = 0.85;

    function updateDistanceLimits() {
      currentFit = getAspectFit(camera.aspect);
      controls.minDistance = 1.78;
      controls.maxDistance = Math.max(6.8, BASE_GLOBAL_DISTANCE * currentFit * 1.45);
    }
    updateDistanceLimits();

    rebuildPins(dataRef.current.pinnedBusinesses, currentPinScale, dataRef.current.selected?.id);

    let transition = null;
    const startCameraTransition = (lat, lon, baseDist, spinOffset = 0, duration = 1.35) => {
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

    // Gentle framing zoom into the active search area
    startCameraTransition(areaCenter.lat, areaCenter.lon, areaCenter.distance || BASE_AREA_DISTANCE, -0.35, 1.45);

    controls.addEventListener("start", () => {
      transition = null;
    });

    controlsApiRef.current = {
      focusArea: () => {
        const c = dataRef.current.areaCenter;
        startCameraTransition(c.lat, c.lon, c.distance || BASE_AREA_DISTANCE, -0.2, 1.15);
      },
      focusGlobal: () => {
        const c = dataRef.current.areaCenter;
        startCameraTransition(Math.max(-35, Math.min(45, c.lat * 0.45 + 8)), c.lon, BASE_GLOBAL_DISTANCE, 0.12, 1.15);
      },
      focusPin: (b) => {
        setSelected(b);
        startCameraTransition(b._pinLat, b._pinLon, BASE_PIN_DISTANCE, 0, 0.95);
      },
      zoomBy: (factor) => {
        transition = null;
        const len = camera.position.length();
        const nextLen = THREE.MathUtils.clamp(len * factor, controls.minDistance, controls.maxDistance);
        camera.position.setLength(nextLen);
        controls.update();
      },
      syncSceneData: (items, selectedId) => {
        rebuildPins(items, currentPinScale, selectedId);
      },
    };

    // Raycast hover + tap on pin heads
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
      latLonToVec3(active._pinLat, active._pinLon, GLOBE_RADIUS + 0.058 * currentPinScale, _vecProj);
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

      if (transition) {
        transition.elapsed += dt;
        const rawT = Math.min(1, transition.elapsed / transition.duration);
        const ease = 1 - Math.pow(1 - rawT, 3);
        const sweep = (1 - ease) * transition.spinOffset * 48;
        latLonToVec3(transition.targetLat, transition.targetLon + sweep, 1, _camGoal);
        const dist = THREE.MathUtils.lerp(transition.startDist, transition.targetDist, ease);
        _camGoal.multiplyScalar(dist);
        camera.position.lerp(_camGoal, 1 - Math.exp(-dt * 5.8));
        camera.lookAt(0, 0, 0);
        if (rawT >= 1 && camera.position.distanceTo(_camGoal) < 0.014) {
          transition = null;
        }
      } else if (dataRef.current.autoSpin && !reducedMotion) {
        const angle = dt * 0.12;
        const x = camera.position.x;
        const z = camera.position.z;
        camera.position.x = x * Math.cos(angle) - z * Math.sin(angle);
        camera.position.z = x * Math.sin(angle) + z * Math.cos(angle);
      }

      // Scale pins cleanly based on camera distance relative to screen fit
      const effectiveDist = camera.position.length() / Math.max(1, currentFit * 0.85);
      const desiredPinScale = THREE.MathUtils.clamp((effectiveDist - 1.55) / 2.6, 0.24, 0.92);
      if (Math.abs(desiredPinScale - currentPinScale) > 0.025) {
        currentPinScale = desiredPinScale;
        rebuildPins(dataRef.current.pinnedBusinesses, currentPinScale, dataRef.current.selected?.id);
      }

      const sel = dataRef.current.selected;
      if (sel) {
        selRing.visible = true;
        latLonToVec3(sel._pinLat, sel._pinLon, GLOBE_RADIUS + 0.004, selRing.position);
        _vecB.copy(selRing.position).normalize();
        selRing.quaternion.setFromUnitVectors(_vecZ, _vecB);
        const pulse = (1.0 + 0.14 * Math.sin(now * 0.005)) * Math.max(0.45, currentPinScale * 1.2);
        selRing.scale.set(pulse, pulse, pulse);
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
      atmosGeo.dispose();
      atmosMat.dispose();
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
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  useEffect(() => {
    controlsApiRef.current.syncSceneData(pinnedBusinesses, selected?.id || null);
    if (selected && !pinnedBusinesses.some((b) => b.id === selected.id)) {
      setSelected(null);
    }
  }, [pinnedBusinesses, selected]);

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
              onClick={() => controlsApiRef.current.zoomBy(1.28)}
            >
              −
            </button>
            <button
              type="button"
              className="secondary zoom-btn"
              aria-label="Zoom in"
              onClick={() => controlsApiRef.current.zoomBy(0.78)}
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
