import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { createEarthTextures } from "./worldMapData.js";

const GLOBE_RADIUS = 1.65;
const GLOBAL_DISTANCE = 4.9;
const AREA_DISTANCE = 2.65;
const PIN_DISTANCE = 2.15;

// Reusable module-scope math helpers (zero GC inside animation loop)
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _vecUp = new THREE.Vector3(0, 1, 0);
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

export default function GlobeMapView({ businesses = [], lastJob = null }) {
  const mountRef = useRef(null);
  const [selected, setSelected] = useState(null);
  const [autoSpin, setAutoSpin] = useState(false);
  const [dockCollapsed, setDockCollapsed] = useState(false);

  const pinnedBusinesses = useMemo(
    () =>
      businesses.filter(
        (b) => Number.isFinite(Number(b.latitude)) && Number.isFinite(Number(b.longitude))
      ),
    [businesses]
  );

  // Area centroid for animated zoom/pan entrance
  const areaCenter = useMemo(() => {
    if (
      Number.isFinite(Number(lastJob?.search_center_lat)) &&
      Number.isFinite(Number(lastJob?.search_center_lon))
    ) {
      return {
        lat: Number(lastJob.search_center_lat),
        lon: Number(lastJob.search_center_lon),
        label: lastJob.resolved_area_name || lastJob.area_name || "Selected area",
      };
    }
    if (pinnedBusinesses.length > 0) {
      const avgLat =
        pinnedBusinesses.reduce((sum, b) => sum + Number(b.latitude), 0) /
        pinnedBusinesses.length;
      const avgLon =
        pinnedBusinesses.reduce((sum, b) => sum + Number(b.longitude), 0) /
        pinnedBusinesses.length;
      return {
        lat: avgLat,
        lon: avgLon,
        label: pinnedBusinesses[0].city || "Discovered area",
      };
    }
    return { lat: 40.7128, lon: -74.006, label: "New York" };
  }, [lastJob, pinnedBusinesses]);

  const dataRef = useRef({
    pinnedBusinesses,
    areaCenter,
    autoSpin,
  });
  dataRef.current = { pinnedBusinesses, areaCenter, autoSpin };

  const controlsApiRef = useRef({
    focusArea: () => {},
    focusGlobal: () => {},
    focusPin: () => {},
    rebuildPins: () => {},
  });

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return undefined;

    const isSoftwareGl = detectSoftwareGl();
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x040a1f, 0.045);

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 320);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    // Start further back & offset longitude for a sweeping spin-and-pan entrance
    latLonToVec3(areaCenter.lat + 14, areaCenter.lon - 85, GLOBAL_DISTANCE, camera.position);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x030714, 0);
    container.appendChild(renderer.domElement);

    // Studio reflection environment
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    // Lighting rig: cool hemisphere + royal blue key + azure rim light
    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x0b1638, 0.95);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xe0f2fe, 1.85);
    keyLight.position.set(5.5, 4.0, 5.0);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.3);
    rimLight.position.set(-5.0, 2.5, -4.5);
    scene.add(rimLight);

    const fillLight = new THREE.PointLight(0x2563eb, 2.4, 18);
    fillLight.position.set(0, -3.5, 4.2);
    scene.add(fillLight);

    // Procedural Earth globe
    const maxAniso = renderer.capabilities.getMaxAnisotropy?.() || 4;
    const { colorCanvas, roughCanvas } = createEarthTextures(maxAniso);

    const colorTex = new THREE.CanvasTexture(colorCanvas);
    colorTex.colorSpace = THREE.SRGBColorSpace;
    colorTex.anisotropy = maxAniso;

    const roughTex = new THREE.CanvasTexture(roughCanvas);
    roughTex.colorSpace = THREE.NoColorSpace;
    roughTex.anisotropy = maxAniso;

    const globeGroup = new THREE.Group();
    scene.add(globeGroup);

    const earthGeo = new THREE.SphereGeometry(GLOBE_RADIUS, 72, 54);
    const earthMat = new THREE.MeshStandardMaterial({
      map: colorTex,
      roughnessMap: roughTex,
      roughness: 0.72,
      metalness: 0.18,
      emissive: new THREE.Color(0x0b2566),
      emissiveIntensity: 0.28,
    });
    const earthMesh = new THREE.Mesh(earthGeo, earthMat);
    globeGroup.add(earthMesh);

    // Royal blue Fresnel atmosphere shell
    const atmosGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.075, 56, 42);
    const atmosMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColorInner: { value: new THREE.Color(0x38bdf8) },
        uColorOuter: { value: new THREE.Color(0x2563eb) },
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = position;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColorInner;
        uniform vec3 uColorOuter;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        void main() {
          float fresnel = pow(max(0.0, 1.0 - max(0.0, dot(vNormal, vViewDir))), 2.8);
          float aurora = 0.55 + 0.45 * sin(vLocalPos.x * 3.5 + uTime * 0.7) * cos(vLocalPos.y * 2.8 - uTime * 0.45);
          vec3 col = mix(uColorOuter, uColorInner, clamp(fresnel * 1.15 * aurora, 0.0, 1.0));
          float alpha = fresnel * (0.68 + 0.22 * aurora);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const atmosMesh = new THREE.Mesh(atmosGeo, atmosMat);
    atmosMesh.renderOrder = 2;
    globeGroup.add(atmosMesh);

    // Outer volumetric halo ring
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
          float rim = pow(max(0.0, dot(vNormal, vViewDir)), 3.8);
          gl_FragColor = vec4(uColor * 1.35, rim * 0.55);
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

    // Orbital aurora ring accents
    const ringGeo = new THREE.TorusGeometry(GLOBE_RADIUS * 1.3, 0.004, 8, 128);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringA = new THREE.Mesh(ringGeo, ringMat);
    ringA.rotation.x = Math.PI * 0.42;
    ringA.rotation.y = Math.PI * 0.14;
    globeGroup.add(ringA);

    // Subtle deep-space starfield
    const starCount = 420;
    const starPositions = new Float32Array(starCount * 3);
    const starColors = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 10 + Math.random() * 14;
      const u = Math.random() * 2 - 1;
      const theta = Math.random() * Math.PI * 2;
      const rad = Math.sqrt(1 - u * u);
      starPositions[i * 3] = r * rad * Math.cos(theta);
      starPositions[i * 3 + 1] = r * u;
      starPositions[i * 3 + 2] = r * rad * Math.sin(theta);
      const mix = Math.random();
      _color.setRGB(0.62 + 0.35 * mix, 0.78 + 0.22 * mix, 1.0);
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
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);

    // Instanced 3D pins (composite: glowing base disc + vertical stem + luminous beacon head)
    const pinBaseGeo = new THREE.CylinderGeometry(0.014, 0.02, 0.006, 12);
    const pinStemGeo = new THREE.CylinderGeometry(0.003, 0.004, 0.075, 8);
    const pinHeadGeo = new THREE.SphereGeometry(0.016, 12, 10);

    const pinBaseMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.72,
    });
    const pinStemMat = new THREE.MeshStandardMaterial({
      color: 0x93c5fd,
      metalness: 0.8,
      roughness: 0.25,
      emissive: new THREE.Color(0x2563eb),
      emissiveIntensity: 0.65,
    });
    const pinHeadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.2,
      metalness: 0.3,
      emissive: new THREE.Color(0x38bdf8),
      emissiveIntensity: 1.4,
    });

    const MAX_PINS = 500;
    const baseMesh = new THREE.InstancedMesh(pinBaseGeo, pinBaseMat, MAX_PINS);
    const stemMesh = new THREE.InstancedMesh(pinStemGeo, pinStemMat, MAX_PINS);
    const headMesh = new THREE.InstancedMesh(pinHeadGeo, pinHeadMat, MAX_PINS);
    headMesh.layers.enable(1); // Dedicated raycast layer
    baseMesh.count = 0;
    stemMesh.count = 0;
    headMesh.count = 0;
    baseMesh.frustumCulled = false;
    stemMesh.frustumCulled = false;
    headMesh.frustumCulled = false;
    globeGroup.add(baseMesh, stemMesh, headMesh);

    function rebuildPins(items) {
      const count = Math.min(items.length, MAX_PINS);
      baseMesh.count = count;
      stemMesh.count = count;
      headMesh.count = count;
      for (let i = 0; i < count; i++) {
        const b = items[i];
        const lat = Number(b.latitude);
        const lon = Number(b.longitude);
        latLonToVec3(lat, lon, GLOBE_RADIUS + 0.002, _vecA);
        _vecB.copy(_vecA).normalize();
        _quat.setFromUnitVectors(_vecUp, _vecB);

        // Base ring flush on surface
        _scale.set(1, 1, 1);
        _mat.compose(_vecA, _quat, _scale);
        baseMesh.setMatrixAt(i, _mat);

        // Stem extending radially outward
        _vecA.copy(_vecB).multiplyScalar(GLOBE_RADIUS + 0.04);
        _mat.compose(_vecA, _quat, _scale);
        stemMesh.setMatrixAt(i, _mat);

        // Beacon head
        const isHigh = Number(b.opportunity_score) >= 75;
        _vecA.copy(_vecB).multiplyScalar(GLOBE_RADIUS + 0.082);
        const headScale = isHigh ? 1.25 : 1.0;
        _scale.set(headScale, headScale, headScale);
        _mat.compose(_vecA, _quat, _scale);
        headMesh.setMatrixAt(i, _mat);
        _color.setHex(b.website_status === "no_website" ? 0x38bdf8 : isHigh ? 0x93c5fd : 0x60a5fa);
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

    rebuildPins(dataRef.current.pinnedBusinesses);

    // OrbitControls
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 1.92;
    controls.maxDistance = 6.5;
    controls.rotateSpeed = 0.65;

    // Scripted camera transition state (cancelled immediately if user grabs the globe)
    let transition = null;
    const startCameraTransition = (lat, lon, dist, spinOffset = 0, duration = 1.9) => {
      if (reducedMotion || isSoftwareGl) {
        latLonToVec3(lat, lon, dist, camera.position);
        camera.lookAt(0, 0, 0);
        transition = null;
        return;
      }
      transition = {
        elapsed: 0,
        duration,
        startPos: camera.position.clone(),
        targetLat: lat,
        targetLon: lon,
        startDist: camera.position.length(),
        targetDist: dist,
        spinOffset,
      };
    };

    // Start with signature spin-in & pan zoom into the active area
    startCameraTransition(areaCenter.lat, areaCenter.lon, AREA_DISTANCE, -0.75, 2.1);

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
        startCameraTransition(c.lat * 0.4 + 12, c.lon, GLOBAL_DISTANCE, 0.25, 1.25);
      },
      focusPin: (b) => {
        setSelected(b);
        startCameraTransition(Number(b.latitude), Number(b.longitude), PIN_DISTANCE, 0, 1.1);
      },
      rebuildPins: (items) => {
        rebuildPins(items);
      },
    };

    // Pointer click raycasting on pin heads (layer 1)
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const onPointerDown = (e) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObject(headMesh, false);
      if (hits.length > 0 && hits[0].instanceId !== undefined) {
        const biz = dataRef.current.pinnedBusinesses[hits[0].instanceId];
        if (biz) {
          controlsApiRef.current.focusPin(biz);
        }
      }
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);

    // Resize handling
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

    // Animation loop with software WebGL pacing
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

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      atmosMat.uniforms.uTime.value = now * 0.001;
      ringA.rotation.z += dt * 0.05;

      if (transition) {
        transition.elapsed += dt;
        const rawT = Math.min(1, transition.elapsed / transition.duration);
        // Smooth ease-out cubic
        const ease = 1 - Math.pow(1 - rawT, 3);
        const sweep = (1 - ease) * transition.spinOffset * 65;
        latLonToVec3(transition.targetLat, transition.targetLon + sweep, 1, _camGoal);
        const dist = THREE.MathUtils.lerp(transition.startDist, transition.targetDist, ease);
        _camGoal.multiplyScalar(dist);
        camera.position.lerp(_camGoal, 1 - Math.exp(-dt * 5.2));
        camera.lookAt(0, 0, 0);
        if (rawT >= 1 && camera.position.distanceTo(_camGoal) < 0.015) {
          transition = null;
        }
      } else if (dataRef.current.autoSpin && !reducedMotion) {
        const angle = dt * 0.14;
        const x = camera.position.x;
        const z = camera.position.z;
        camera.position.x = x * Math.cos(angle) - z * Math.sin(angle);
        camera.position.z = x * Math.sin(angle) + z * Math.cos(angle);
      }

      controls.update();
      renderer.render(scene, camera);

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
      controls.dispose();
      earthGeo.dispose();
      earthMat.dispose();
      atmosGeo.dispose();
      atmosMat.dispose();
      haloGeo.dispose();
      haloMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      starGeo.dispose();
      starMat.dispose();
      pinBaseGeo.dispose();
      pinStemGeo.dispose();
      pinHeadGeo.dispose();
      pinBaseMat.dispose();
      pinStemMat.dispose();
      pinHeadMat.dispose();
      colorTex.dispose();
      roughTex.dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Update pin instances whenever businesses change without tearing down the WebGL canvas
  useEffect(() => {
    controlsApiRef.current.rebuildPins(pinnedBusinesses);
  }, [pinnedBusinesses]);

  return (
    <section className="globe-page" aria-label="3D globe map view">
      <div ref={mountRef} className="globe-canvas-mount" />

      <div className="globe-title-hud">
        <h1>{areaCenter.label}</h1>
        <p>
          {pinnedBusinesses.length} pin{pinnedBusinesses.length === 1 ? "" : "s"}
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
                  {b.name}
                  {b.distance_miles != null ? ` (${b.distance_miles} mi)` : ""}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
    </section>
  );
}
