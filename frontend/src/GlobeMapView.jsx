import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { createEarthTextures } from "./worldMapData.js";

const GLOBE_RADIUS = 1.65;
const GLOBAL_DISTANCE = 4.75;
const AREA_DISTANCE = 2.42;
const PIN_DISTANCE = 1.88;
const EARTH_RADIUS_MILES = 3958.8;

// Reusable module-scope math helpers (zero GC inside animation loop)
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

function buildPerimeterPoints(centerLat, centerLon, radiusMiles, segments = 72) {
  const points = [];
  const angDist = Math.max(0.002, (radiusMiles || 18) / EARTH_RADIUS_MILES);
  const lat1 = THREE.MathUtils.degToRad(centerLat);
  const lon1 = THREE.MathUtils.degToRad(centerLon);

  for (let i = 0; i <= segments; i++) {
    const brng = (i / segments) * Math.PI * 2;
    const lat2 = Math.asin(
      Math.sin(lat1) * Math.cos(angDist) +
        Math.cos(lat1) * Math.sin(angDist) * Math.cos(brng)
    );
    const lon2 =
      lon1 +
      Math.atan2(
        Math.sin(brng) * Math.sin(angDist) * Math.cos(lat1),
        Math.cos(angDist) - Math.sin(lat1) * Math.sin(lat2)
      );
    points.push(
      latLonToVec3(
        THREE.MathUtils.radToDeg(lat2),
        THREE.MathUtils.radToDeg(lon2),
        GLOBE_RADIUS + 0.008
      )
    );
  }
  return points;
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
  const [dockCollapsed, setDockCollapsed] = useState(false);

  // Give businesses exact pin coordinates, separating identical building coords subtly for clickability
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
      const angle = seen * 2.39996; // Golden angle spiral in tiny ~0.0025 deg step
      const offset = 0.0025 * Math.sqrt(seen);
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
        radiusMiles: lastJob?.search_radius_miles || null,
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
        radiusMiles: lastJob.search_radius_miles || null,
      };
    }
    return { lat: 40.7128, lon: -74.006, label: "New York", radiusMiles: 21 };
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
    syncSceneData: () => {},
  });

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return undefined;

    const isSoftwareGl = detectSoftwareGl();
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x03081a, 0.038);

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 320);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.05, 120);
    // Start offset for a cinematic sweeping globe spin-and-zoom entrance
    latLonToVec3(areaCenter.lat + 16, areaCenter.lon - 95, GLOBAL_DISTANCE, camera.position);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.22;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x030714, 0);
    container.appendChild(renderer.domElement);

    // Procedural studio environment reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    // 3-point royal sapphire studio lighting rig
    const hemi = new THREE.HemisphereLight(0xbae6fd, 0x091538, 1.05);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xf0f9ff, 2.2);
    keyLight.position.set(6.0, 4.2, 5.4);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.6);
    rimLight.position.set(-5.8, 2.8, -4.8);
    scene.add(rimLight);

    const indigoBack = new THREE.PointLight(0x4f46e5, 3.0, 20);
    indigoBack.position.set(-2.5, -3.5, -4.0);
    scene.add(indigoBack);

    const royalBottom = new THREE.PointLight(0x2563eb, 2.6, 18);
    royalBottom.position.set(1.5, -3.8, 3.8);
    scene.add(royalBottom);

    // High-detail procedural Earth texture suite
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

    // Main sculpted Earth sphere with specular ocean clearcoat & terrain bump relief
    const earthGeo = new THREE.SphereGeometry(GLOBE_RADIUS, 96, 68);
    const earthMat = new THREE.MeshPhysicalMaterial({
      map: colorTex,
      roughnessMap: roughTex,
      bumpMap: bumpTex,
      bumpScale: 0.028,
      roughness: 0.68,
      metalness: 0.22,
      clearcoat: isSoftwareGl ? 0 : 0.35,
      clearcoatRoughness: 0.42,
      emissive: new THREE.Color(0x0c2c7a),
      emissiveIntensity: 0.36,
    });
    globeGroup.add(new THREE.Mesh(earthGeo, earthMat));

    // Subtle drifting cloud deck
    const cloudGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.014, 64, 48);
    const cloudMat = new THREE.MeshStandardMaterial({
      map: cloudTex,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      roughness: 1.0,
      metalness: 0.0,
    });
    const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    globeGroup.add(cloudMesh);

    // Inner Fresnel limb scattering + swirling royal-blue polar aurora ribbons
    const atmosGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.068, 64, 48);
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
          float fresnel = pow(max(0.0, 1.0 - max(0.0, dot(vNormal, vViewDir))), 2.55);
          float lat = abs(vLocalPos.y);
          float polar = smoothstep(0.45, 0.92, lat);
          float wave = 0.5 + 0.5 * sin(vLocalPos.x * 8.0 + uTime * 0.85) * cos(vLocalPos.z * 7.0 - uTime * 0.6);
          float ribbon = polar * smoothstep(0.25, 0.95, wave);
          vec3 col = mix(uColorBlue, uColorCyan, clamp(fresnel * 1.2 + ribbon * 0.6, 0.0, 1.0));
          col = mix(col, uColorIndigo, polar * 0.35 * (1.0 - wave));
          float alpha = fresnel * 0.72 + ribbon * 0.34;
          gl_FragColor = vec4(col * 1.2, clamp(alpha, 0.0, 0.95));
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const atmosMesh = new THREE.Mesh(atmosGeo, atmosMat);
    atmosMesh.renderOrder = 3;
    globeGroup.add(atmosMesh);

    // Outer volumetric royal-blue halo shell
    const haloGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.22, 48, 36);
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
          float rim = pow(max(0.0, dot(vNormal, vViewDir)), 3.2);
          gl_FragColor = vec4(uColor * 1.5, rim * 0.6);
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

    // Sleek counter-rotating precision orbital rings
    const ringAGeo = new THREE.TorusGeometry(GLOBE_RADIUS * 1.26, 0.0038, 8, 160);
    const ringAMat = new THREE.MeshBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringA = new THREE.Mesh(ringAGeo, ringAMat);
    ringA.rotation.x = Math.PI * 0.44;
    ringA.rotation.y = Math.PI * 0.12;
    globeGroup.add(ringA);

    const ringBGeo = new THREE.TorusGeometry(GLOBE_RADIUS * 1.38, 0.0025, 8, 160);
    const ringBMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.18,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringB = new THREE.Mesh(ringBGeo, ringBMat);
    ringB.rotation.x = Math.PI * 0.62;
    ringB.rotation.y = -Math.PI * 0.28;
    globeGroup.add(ringB);

    // Deep-space sapphire & crisp white starfield
    const starCount = 650;
    const starPositions = new Float32Array(starCount * 3);
    const starColors = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 9.5 + Math.random() * 18;
      const u = Math.random() * 2 - 1;
      const theta = Math.random() * Math.PI * 2;
      const rad = Math.sqrt(1 - u * u);
      starPositions[i * 3] = r * rad * Math.cos(theta);
      starPositions[i * 3 + 1] = r * u;
      starPositions[i * 3 + 2] = r * rad * Math.sin(theta);
      const mix = Math.random();
      _color.setRGB(0.58 + 0.42 * mix, 0.76 + 0.24 * mix, 1.0);
      starColors[i * 3] = _color.r;
      starColors[i * 3 + 1] = _color.g;
      starColors[i * 3 + 2] = _color.b;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
    starGeo.setAttribute("color", new THREE.BufferAttribute(starColors, 3));
    const starMat = new THREE.PointsMaterial({
      size: 0.045,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    scene.add(new THREE.Points(starGeo, starMat));

    // Area search perimeter ring on the curved globe surface
    const perimeterGeo = new THREE.BufferGeometry();
    const perimeterMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.75,
    });
    const perimeterLine = new THREE.Line(perimeterGeo, perimeterMat);
    globeGroup.add(perimeterLine);

    // Selected pin highlight ring
    const selRingGeo = new THREE.RingGeometry(0.018, 0.028, 32);
    const selRingMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const selRing = new THREE.Mesh(selRingGeo, selRingMat);
    selRing.visible = false;
    globeGroup.add(selRing);

    // Instanced 3D composite business pins (base ring + slender stem + faceted diamond/beacon crown)
    const pinBaseGeo = new THREE.RingGeometry(0.006, 0.013, 18);
    pinBaseGeo.rotateX(-Math.PI / 2);
    const pinStemGeo = new THREE.CylinderGeometry(0.0014, 0.0022, 0.06, 8);
    const pinHeadGeo = new THREE.OctahedronGeometry(0.011, 1);

    const pinBaseMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const pinStemMat = new THREE.MeshStandardMaterial({
      color: 0xbfdbfe,
      metalness: 0.88,
      roughness: 0.2,
      emissive: new THREE.Color(0x2563eb),
      emissiveIntensity: 0.75,
    });
    const pinHeadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.16,
      metalness: 0.35,
      emissive: new THREE.Color(0x38bdf8),
      emissiveIntensity: 1.55,
    });

    const MAX_PINS = 500;
    const baseMesh = new THREE.InstancedMesh(pinBaseGeo, pinBaseMat, MAX_PINS);
    const stemMesh = new THREE.InstancedMesh(pinStemGeo, pinStemMat, MAX_PINS);
    const headMesh = new THREE.InstancedMesh(pinHeadGeo, pinHeadMat, MAX_PINS);
    headMesh.layers.enable(1); // Dedicated raycast layer
    baseMesh.frustumCulled = false;
    stemMesh.frustumCulled = false;
    headMesh.frustumCulled = false;
    globeGroup.add(baseMesh, stemMesh, headMesh);

    let currentPinScale = 1.0;

    function rebuildPins(items, pinScale = 1.0) {
      const count = Math.min(items.length, MAX_PINS);
      baseMesh.count = count;
      stemMesh.count = count;
      headMesh.count = count;
      const stemHeight = 0.06 * pinScale;

      for (let i = 0; i < count; i++) {
        const b = items[i];
        latLonToVec3(b._pinLat, b._pinLon, GLOBE_RADIUS + 0.0025, _vecA);
        _vecB.copy(_vecA).normalize();
        _quat.setFromUnitVectors(_vecUp, _vecB);

        // Flush base ring
        _scale.set(pinScale, pinScale, pinScale);
        _mat.compose(_vecA, _quat, _scale);
        baseMesh.setMatrixAt(i, _mat);

        // Slender vertical spire
        _vecA.copy(_vecB).multiplyScalar(GLOBE_RADIUS + stemHeight * 0.5 + 0.0025);
        _scale.set(pinScale, pinScale, pinScale);
        _mat.compose(_vecA, _quat, _scale);
        stemMesh.setMatrixAt(i, _mat);

        // Faceted glowing beacon crown
        const isHigh = Number(b.opportunity_score) >= 75;
        const isNoSite = b.website_status === "no_website";
        const crownFactor = (isHigh ? 1.25 : 1.0) * pinScale;
        _vecA.copy(_vecB).multiplyScalar(GLOBE_RADIUS + stemHeight + 0.006 * pinScale);
        _scale.set(crownFactor, crownFactor, crownFactor);
        _mat.compose(_vecA, _quat, _scale);
        headMesh.setMatrixAt(i, _mat);

        if (isHigh) _color.setHex(0xfef08a); // Gold spotlight for high-priority opportunities
        else if (isNoSite) _color.setHex(0x38bdf8); // Electric azure for no-website opportunities
        else _color.setHex(0x93c5fd); // Sapphire for others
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

    function updatePerimeter(center) {
      if (!center || !Number.isFinite(center.lat) || !Number.isFinite(center.lon)) {
        perimeterLine.visible = false;
        return;
      }
      const pts = buildPerimeterPoints(center.lat, center.lon, center.radiusMiles || 18, 72);
      perimeterGeo.setFromPoints(pts);
      perimeterLine.visible = true;
    }

    rebuildPins(dataRef.current.pinnedBusinesses, currentPinScale);
    updatePerimeter(dataRef.current.areaCenter);

    // OrbitControls with close zoom so individual city pins separate cleanly
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 1.74;
    controls.maxDistance = 6.4;
    controls.rotateSpeed = 0.55;
    controls.zoomSpeed = 0.8;

    let transition = null;
    const startCameraTransition = (lat, lon, dist, spinOffset = 0, duration = 1.85) => {
      if (reducedMotion || isSoftwareGl) {
        latLonToVec3(lat, lon, dist, camera.position);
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
        targetDist: dist,
        spinOffset,
      };
    };

    // Cinematic spin-and-zoom pan into the active area
    startCameraTransition(areaCenter.lat, areaCenter.lon, AREA_DISTANCE, -0.82, 2.2);

    controls.addEventListener("start", () => {
      transition = null;
    });

    controlsApiRef.current = {
      focusArea: () => {
        const c = dataRef.current.areaCenter;
        startCameraTransition(c.lat, c.lon, AREA_DISTANCE, -0.45, 1.45);
      },
      focusGlobal: () => {
        const c = dataRef.current.areaCenter;
        startCameraTransition(c.lat * 0.35 + 14, c.lon, GLOBAL_DISTANCE, 0.25, 1.25);
      },
      focusPin: (b) => {
        setSelected(b);
        startCameraTransition(b._pinLat, b._pinLon, PIN_DISTANCE, 0, 1.05);
      },
      syncSceneData: (items, center) => {
        rebuildPins(items, currentPinScale);
        updatePerimeter(center);
      },
    };

    // Raycast hover + click on pin heads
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

    const onResize = () => {
      if (!container) return;
      const w = Math.max(container.clientWidth, 320);
      const h = Math.max(container.clientHeight, 320);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(container);

    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();

    function afterDraw(cb) {
      const gl = renderer.getContext();
      if (!gl?.fenceSync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function updateFloatingLabel() {
      const el = labelRef.current;
      if (!el) return;
      const target = dataRef.current.hovered || dataRef.current.selected;
      if (!target) {
        el.style.opacity = "0";
        return;
      }
      latLonToVec3(target._pinLat, target._pinLon, GLOBE_RADIUS + 0.08 * currentPinScale, _vecProj);
      // Hide label if pin is behind the globe horizon
      const camDir = _vecB.copy(camera.position).normalize();
      const pinDir = _vecA.copy(_vecProj).normalize();
      if (camDir.dot(pinDir) < 0.12) {
        el.style.opacity = "0";
        return;
      }
      _vecProj.project(camera);
      const x = (_vecProj.x * 0.5 + 0.5) * container.clientWidth;
      const y = (-_vecProj.y * 0.5 + 0.5) * container.clientHeight;
      el.style.opacity = "1";
      el.style.transform = `translate(-50%, -120%) translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    }

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      atmosMat.uniforms.uTime.value = now * 0.001;
      cloudMesh.rotation.y += dt * 0.012;
      ringA.rotation.z += dt * 0.032;
      ringB.rotation.z -= dt * 0.022;

      if (transition) {
        transition.elapsed += dt;
        const rawT = Math.min(1, transition.elapsed / transition.duration);
        const ease = 1 - Math.pow(1 - rawT, 3);
        const sweep = (1 - ease) * transition.spinOffset * 60;
        latLonToVec3(transition.targetLat, transition.targetLon + sweep, 1, _camGoal);
        const dist = THREE.MathUtils.lerp(transition.startDist, transition.targetDist, ease);
        _camGoal.multiplyScalar(dist);
        camera.position.lerp(_camGoal, 1 - Math.exp(-dt * 5.0));
        camera.lookAt(0, 0, 0);
        if (rawT >= 1 && camera.position.distanceTo(_camGoal) < 0.012) {
          transition = null;
        }
      } else if (dataRef.current.autoSpin && !reducedMotion) {
        const angle = dt * 0.14;
        const x = camera.position.x;
        const z = camera.position.z;
        camera.position.x = x * Math.cos(angle) - z * Math.sin(angle);
        camera.position.z = x * Math.sin(angle) + z * Math.cos(angle);
      }

      // Dynamically scale pins with camera zoom distance so individual city pins separate cleanly!
      const camDist = camera.position.length();
      const desiredPinScale = THREE.MathUtils.clamp((camDist - 1.55) / 2.2, 0.28, 1.05);
      if (Math.abs(desiredPinScale - currentPinScale) > 0.02) {
        currentPinScale = desiredPinScale;
        rebuildPins(dataRef.current.pinnedBusinesses, currentPinScale);
      }

      // Keep selected pin gold halo ring flush & scaled cleanly
      const sel = dataRef.current.selected;
      if (sel) {
        selRing.visible = true;
        latLonToVec3(sel._pinLat, sel._pinLon, GLOBE_RADIUS + 0.0045, selRing.position);
        _vecB.copy(selRing.position).normalize();
        selRing.quaternion.setFromUnitVectors(_vecZ, _vecB);
        const pulse = (1.0 + 0.16 * Math.sin(now * 0.005)) * currentPinScale;
        selRing.scale.set(pulse, pulse, pulse);
      } else {
        selRing.visible = false;
      }

      controls.update();
      renderer.render(scene, camera);
      updateFloatingLabel();

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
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
      ringAGeo.dispose();
      ringAMat.dispose();
      ringBGeo.dispose();
      ringBMat.dispose();
      starGeo.dispose();
      starMat.dispose();
      perimeterGeo.dispose();
      perimeterMat.dispose();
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
    controlsApiRef.current.syncSceneData(pinnedBusinesses, areaCenter);
    if (selected && !pinnedBusinesses.some((b) => b.id === selected.id)) {
      setSelected(null);
    }
  }, [pinnedBusinesses, areaCenter]);

  const activeLabel = hovered || selected;

  return (
    <section className="globe-page" aria-label="3D globe map view">
      <div ref={mountRef} className="globe-canvas-mount" />

      {/* Projected floating pin callout tracking exact 3D pin */}
      <div ref={labelRef} className="pin-float-label" style={{ opacity: 0 }}>
        <strong>{activeLabel?.name}</strong>
        {activeLabel?.city ? <span>{activeLabel.city}</span> : null}
      </div>

      <div className="globe-title-hud">
        <h1>{areaCenter.label}</h1>
        <p>
          {pinnedBusinesses.length} pin{pinnedBusinesses.length === 1 ? "" : "s"}
          {activeCategoryLabel ? ` · ${activeCategoryLabel}` : ""}
          {lastJob?.search_area_label ? ` · ${lastJob.search_area_label}` : ""}
        </p>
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

      <div className={`globe-dock-wrap${dockCollapsed ? " collapsed" : ""}`}>
        <button
          type="button"
          className="globe-dock-toggle"
          onClick={() => setDockCollapsed((c) => !c)}
        >
          {dockCollapsed ? "▴ Show Controls" : "▾ Hide Controls"}
        </button>
        <div className="globe-dock">
          <button type="button" onClick={() => controlsApiRef.current.focusArea()}>
            Focus area
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => controlsApiRef.current.focusGlobal()}
          >
            Global view
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => setAutoSpin((s) => !s)}
          >
            {autoSpin ? "Stop spin" : "Auto-spin"}
          </button>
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
