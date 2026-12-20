// High-detail procedural equirectangular Earth texture suite (zero external 404 assets).
// Generates albedo (SRGB), elevation bump (linear), ocean/land roughness (linear), and drifting cloud layer.

export const CONTINENT_POLYGONS = [
  // North America (refined coastline with Baja, Florida, Gulf, Hudson Bay, Alaska, Nova Scotia)
  [
    [-168,66],[-166,68],[-162,70],[-156,71],[-148,70],[-140,70],[-133,69],[-126,70],[-118,68],
    [-110,68],[-102,68],[-96,70],[-90,68],[-84,66],[-81,62],[-85,59],[-89,57],[-85,53],[-81,52],
    [-78,56],[-78,61],[-74,62],[-68,60],[-64,58],[-58,54],[-56,51],[-59,48],[-62,46],[-64,44],
    [-67,44],[-70,42],[-71,41],[-74,40.5],[-75.5,38],[-76,35.5],[-79,33.5],[-81,30.5],[-80,26.5],
    [-81.2,25.2],[-82.4,26.5],[-83,29],[-85.5,30],[-89,29.3],[-90.5,29.2],[-93.5,29.7],[-96,28.2],
    [-97.3,25.9],[-97.2,22.2],[-96,19.4],[-94,18.2],[-91,18.5],[-90,21.2],[-87.2,21.5],[-87.8,18.5],
    [-88.5,16.2],[-86,15.9],[-83.3,14.8],[-83.2,11.2],[-81.5,8.5],[-79.5,9],[-77.5,7.8],[-79,7.3],
    [-81,8],[-83.5,8.7],[-85.8,10.5],[-88,13],[-91.5,14.3],[-95,16.2],[-99,16.7],[-103,18.2],
    [-105.5,20.5],[-107.5,24.2],[-110.2,27.2],[-113,31.2],[-114.6,31.5],[-112.5,28.2],[-110.5,24.8],
    [-110,22.8],[-112,24.8],[-114.8,28.2],[-116.5,31.5],[-117.2,32.7],[-119,34],[-121,35.2],
    [-122.5,37.8],[-124,40.2],[-124.5,43.2],[-124.2,46.8],[-124.8,48.5],[-127.5,50.5],[-130,54.2],
    [-134.5,57.5],[-138,59.4],[-142,60],[-147,61.2],[-151.5,59.8],[-154,57.5],[-158,56.2],
    [-162,55.2],[-165,54.8],[-163,56.8],[-161,58.8],[-164,60.2],[-166,62],[-163,63.5],[-166,65.2]
  ],
  // Baffin / Arctic islands
  [[-80,73],[-72,72],[-65,67],[-66,63],[-74,64],[-78,69]],
  [[-118,75],[-106,74],[-104,70],[-116,70]],
  [[-96,76],[-85,78],[-78,76],[-82,73],[-94,74]],
  // Greenland
  [[-44,60],[-37,63],[-32,68],[-22,71],[-18,76],[-19,80],[-28,82.5],[-42,83.2],[-55,81.8],[-68,78],[-62,74],[-54,70],[-51,65],[-48,61]],
  // Iceland
  [[-24,64.2],[-21,65.8],[-16,66.2],[-13.8,65],[-15,64],[-20,63.5],[-23,63.9]],
  // Cuba, Hispaniola, Jamaica, Puerto Rico
  [[-84.9,21.8],[-82.2,23.1],[-78.5,22.5],[-74.4,20.2],[-77.5,19.9],[-80.8,21.6]],
  [[-74.3,18.4],[-71.5,19.8],[-68.4,18.5],[-71.5,17.8],[-74.2,18.1]],
  [[-78.3,18.2],[-76.3,18.4],[-76.5,17.8],[-78.2,17.9]],
  // South America
  [
    [-77.5,7.8],[-75.5,10.5],[-72,11.8],[-68,10.8],[-63,10.4],[-59,8.2],[-55,5.8],[-51,2.2],
    [-49,-0.8],[-44,-2.5],[-39,-3.4],[-35.2,-5.8],[-34.8,-8.5],[-37.5,-11.5],[-39,-14.8],
    [-40,-18.5],[-41.5,-22.2],[-44,-23.2],[-47.8,-25.5],[-49,-28.8],[-51.5,-32.2],[-53.5,-34.8],
    [-57.5,-36.2],[-59,-38.8],[-63,-40.5],[-65.5,-43.2],[-66,-46.8],[-68,-50.5],[-67,-54],
    [-70.5,-55.5],[-74,-53],[-75.2,-47.5],[-73.5,-41.5],[-72.5,-36.5],[-71.5,-30.5],[-70.5,-24],
    [-70.2,-18.5],[-75,-15],[-79,-10.5],[-81.2,-5.2],[-80,-1.5],[-78.5,2.5],[-77.5,5.5]
  ],
  // Europe + Scandinavia + Balkans + Iberia + Italy
  [
    [-9.2,37],[-9.4,39.5],[-8.8,42.5],[-5.5,43.5],[-1.8,43.4],[-1.5,46.2],[-4.5,48.2],[-1,49.6],
    [1.6,50.8],[3.8,51.8],[5.5,53.2],[8.5,54.2],[8.5,56.8],[10.6,57.6],[11,55.8],[12.5,55.4],
    [11.5,54.2],[14.2,54],[18.5,54.8],[21,56.2],[23,58.5],[24.5,59.6],[28,60.2],[26,60.8],
    [22,60.8],[21.2,62.8],[25,65.5],[21.5,64.8],[19,61.5],[17.5,59.2],[16,56.5],[13.5,55.6],
    [11.5,58.2],[9.2,58.8],[5.5,59.8],[5.2,62.2],[9.5,64.5],[13.5,66.8],[17.5,69.2],[23,70.8],
    [28.5,70.8],[32,69.5],[36.5,68.2],[40,67],[35,64.5],[38,64],[41,66.5],[48,68],[56,69.2],
    [60,68],[58,61],[52,55],[46,48],[41,47.2],[38.5,45.2],[35.2,44.6],[32.5,46.2],[28.8,44.8],
    [27.8,42.2],[26.2,40.8],[23.8,37.8],[22.2,36.8],[20.2,38.8],[19.2,41.8],[15.8,44.5],[13.2,45.6],
    [12.8,43.5],[15.8,41.2],[18.2,40.2],[16.2,38.2],[13.8,40.8],[10.4,43.8],[7.8,43.8],[4.8,43.4],
    [2.8,42],[0.2,39.5],[-1.8,36.8],[-5.5,36.1],[-8,36.8]
  ],
  // Sicily
  [[12.5,37.8],[15.5,38.2],[15.2,36.8],[12.8,37.4]],
  // UK & Ireland
  [[-5.6,50.1],[-3.2,50.5],[0.6,50.9],[1.7,52.2],[0.4,53.6],[-1.4,55.2],[-2.2,57.4],[-4.8,58.5],[-5.8,56.8],[-4.9,54.8],[-3.8,53.2],[-4.8,51.6]],
  [[-10.2,51.8],[-9.5,53.8],[-7.6,55.2],[-5.8,54.5],[-6.2,52.4],[-8.4,51.7]],
  // Africa
  [
    [-17.2,14.8],[-16.8,19.5],[-14.5,24.2],[-10.5,29.5],[-6.2,35.6],[-2.2,35.2],[3,36.9],[8.5,37.2],
    [11,36.8],[10.8,33.5],[15.2,32.2],[20.2,32.8],[25,31.6],[32,31.4],[34.5,27.5],[37.2,21.5],
    [40.8,15.5],[43.4,12.5],[48.8,11.6],[51.2,11.5],[48.8,6.8],[44.5,2.2],[41.2,-1.5],[40.2,-7.5],
    [40.2,-12.8],[37.2,-17.8],[35,-21.8],[33,-25.8],[30,-30.5],[25.5,-33.9],[20.2,-34.8],[18.2,-33.8],
    [16.2,-28],[14.2,-22.5],[12,-16.8],[12.8,-10.5],[11,-5.5],[9.2,-1],[9.5,3.8],[5.5,4.5],
    [1.8,6.1],[-3.8,5.2],[-7.8,4.6],[-11.5,6.8],[-14.5,10.2],[-16.8,12.6]
  ],
  // Madagascar
  [[44.2,-25],[47,-24.6],[49.8,-16.5],[49.2,-12.2],[46.5,-15.5],[44.2,-20.2]],
  // Asia / Eurasia (Arabia, India, SE Asia, China, Korea, Kamchatka, Siberia)
  [
    [26.2,40.8],[29,41.2],[35.2,42],[41.2,41.6],[44,44.5],[48,47],[55,54],[60,68],[68,72.5],
    [76,73.5],[88,75.5],[104,77.2],[118,74.2],[134,72.5],[148,71.2],[162,69.8],[174,66.2],[170,62],
    [162,59],[158,52],[152,58],[144,58],[141,53],[136,45.5],[131,42.5],[129.5,39],[129.2,35.2],
    [126.2,35.5],[125.5,39.5],[122.2,40.5],[118.2,38.8],[122.2,37],[120.5,34.5],[122,31.2],[120.8,27.5],
    [117.5,23.5],[113.5,22],[108.5,21.2],[106.5,18.2],[109.2,13.2],[106.8,10.2],[104.2,10.5],[101.2,13.4],
    [100.2,9],[103.8,1.5],[100.5,4.2],[98.5,9.5],[97.2,16],[94,18.5],[90.8,22.2],[86.5,20.2],
    [82,16.5],[80,12.5],[77.5,8.2],[75.2,12],[72.8,19],[69.2,22.5],[66.5,25.2],[60,25.5],
    [56.5,26.8],[52.2,27.2],[49,29.8],[50.5,26.2],[54.8,24.8],[59.5,22.4],[54.2,16.8],[48.5,14.2],
    [43.4,12.6],[40.5,17.2],[36.8,24.2],[34.8,29.4],[35.6,33.8],[35.8,36.4],[30.5,36.4],[26.5,38.5]
  ],
  // Sri Lanka
  [[79.8,9.5],[81.8,7.4],[80.5,6.0],[79.7,7.5]],
  // Japan
  [[130.2,31.2],[133.5,33.8],[136.5,34.8],[140.5,35.6],[141.5,38.8],[140.8,41.4],[145.2,43.8],[142.5,45.2],[140,42.8],[136.5,37.2],[132.5,35],[130,33.2]],
  // Taiwan & Philippines
  [[120.2,22.2],[121.8,25],[121.4,22.2]],
  [[120,18.2],[122.8,14.5],[125.5,11.5],[126.2,7.2],[122.5,7.2],[121,12.5],[119.5,16.5]],
  // Indonesia / Borneo / New Guinea
  [[95.5,5.5],[99.5,2.2],[105.5,-5.8],[102.5,-4.5],[97.5,1.2]],
  [[105.8,-6],[114.8,-8.4],[115,-7.6],[106.8,-5.8]],
  [[109,1.2],[115.2,6.5],[118.8,3.2],[116,-3.2],[111,-3.2]],
  [[131,-2],[141,-2.8],[148,-8.5],[146.5,-10.2],[138,-8.2],[133,-4.2]],
  // Australia & Tasmania
  [
    [114,-21.8],[118.5,-19.8],[122.5,-17],[126.5,-13.5],[130.8,-11.8],[135.5,-12.2],[136.8,-15.5],
    [141.2,-16.8],[142.6,-10.8],[145.5,-15.5],[149.2,-20.2],[152.5,-24.8],[153.5,-28.5],[151.5,-33.5],
    [149.8,-37.5],[144.8,-38.6],[139.2,-36.8],[135.8,-34.5],[131.2,-31.8],[124.2,-33.5],[118.5,-35],
    [115.2,-34],[113.8,-27.5]
  ],
  [[144.8,-40.8],[148,-40.8],[147.2,-43.4],[145.4,-43.0]],
  // New Zealand
  [[172.8,-34.6],[175,-37],[178.2,-37.8],[175.8,-41.4],[173.8,-39.2],[173.2,-36.8]],
  [[166.8,-45.8],[171.2,-42.2],[173.8,-41.2],[172.5,-44.2],[168.8,-46.6]],
  // Antarctica
  [[-180,-72],[-140,-73],[-100,-72],[-65,-65],[-55,-69],[-30,-74],[0,-70],[45,-68],[85,-67],[125,-67],[165,-71],[180,-72],[180,-90],[-180,-90]],
];

const METROS = [
  [-74.0, 40.7], [-87.6, 41.9], [-118.2, 34.0], [-122.4, 37.8], [-80.2, 25.8],
  [-79.4, 43.7], [-95.4, 29.8], [-77.0, 38.9], [-71.1, 42.4], [-99.1, 19.4],
  [-75.1, 40.0], [-84.4, 33.8], [-115.2, 36.2], [-122.3, 47.6], [-96.8, 32.8],
  [-46.6, -23.6], [-43.2, -22.9], [-58.4, -34.6], [-70.6, -33.4], [-74.1, 4.7],
  [-0.1, 51.5], [2.3, 48.9], [13.4, 52.5], [12.5, 41.9], [-3.7, 40.4],
  [4.9, 52.4], [16.4, 48.2], [21.0, 52.2], [18.1, 59.3], [37.6, 55.8],
  [28.9, 41.0], [55.3, 25.2], [46.7, 24.7], [31.2, 30.0], [3.4, 6.5],
  [28.0, -26.2], [72.8, 19.1], [77.2, 28.6], [88.4, 22.6], [77.6, 13.0],
  [100.5, 13.8], [103.8, 1.3], [106.8, -6.2], [114.2, 22.3], [121.5, 31.2],
  [116.4, 39.9], [113.3, 23.1], [139.7, 35.7], [135.5, 34.7], [127.0, 37.6],
  [121.0, 14.6], [151.2, -33.9], [144.9, -37.8], [174.7, -36.8],
];

// Deterministic pseudo-noise for crisp procedural mountains & cloud wisps
function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function lonToX(lon, w) {
  return ((lon + 180) / 360) * w;
}

function latToY(lat, h) {
  return ((90 - lat) / 180) * h;
}

function traceContinents(ctx, w, h) {
  ctx.beginPath();
  for (const poly of CONTINENT_POLYGONS) {
    for (let i = 0; i < poly.length; i++) {
      const x = lonToX(poly[i][0], w);
      const y = latToY(poly[i][1], h);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
}

export function createEarthTextures() {
  const width = 2048;
  const height = 1024;

  // --- 1. Color / Albedo Canvas (SRGB) ---
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = width;
  colorCanvas.height = height;
  const ctx = colorCanvas.getContext("2d");

  // Deep royal sapphire bathymetry
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, height);
  oceanGrad.addColorStop(0.0, "#102d73");
  oceanGrad.addColorStop(0.18, "#071a4a");
  oceanGrad.addColorStop(0.5, "#040f30");
  oceanGrad.addColorStop(0.82, "#071a4a");
  oceanGrad.addColorStop(1.0, "#123078");
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle mid-ocean ridges & trenches
  for (let i = 0; i < 95; i++) {
    const cx = hash2(i, 1.3) * width;
    const cy = hash2(i, 4.7) * height;
    const r = 70 + hash2(i, 9.1) * 180;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    const bright = i % 3 === 0;
    g.addColorStop(0, bright ? "rgba(37, 99, 235, 0.14)" : "rgba(2, 6, 23, 0.25)");
    g.addColorStop(1, "rgba(4, 15, 48, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }

  // Fine cartographic graticule
  ctx.strokeStyle = "rgba(96, 165, 250, 0.11)";
  ctx.lineWidth = 0.85;
  for (let lon = -180; lon <= 180; lon += 10) {
    const x = lonToX(lon, width);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let lat = -80; lat <= 80; lat += 10) {
    const y = latToY(lat, height);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Primary meridian & equator glow lines
  ctx.strokeStyle = "rgba(125, 211, 252, 0.28)";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, height / 2);
  ctx.lineTo(width, height / 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(width / 2, 0);
  ctx.lineTo(width / 2, height);
  ctx.stroke();

  // Multi-step luminous continental shelf bathymetry glow
  ctx.save();
  traceContinents(ctx, width, height);
  ctx.strokeStyle = "rgba(37, 99, 235, 0.26)";
  ctx.lineWidth = 26;
  ctx.lineJoin = "round";
  ctx.stroke();
  ctx.strokeStyle = "rgba(56, 189, 248, 0.28)";
  ctx.lineWidth = 10;
  ctx.stroke();
  ctx.restore();

  // Sculpted continental fill clipped for internal elevation & grid details
  ctx.save();
  traceContinents(ctx, width, height);
  ctx.clip();

  const landGrad = ctx.createLinearGradient(0, 0, 0, height);
  landGrad.addColorStop(0.0, "#2f57b0");
  landGrad.addColorStop(0.18, "#18367a");
  landGrad.addColorStop(0.42, "#132c68");
  landGrad.addColorStop(0.6, "#163374");
  landGrad.addColorStop(0.84, "#1e4290");
  landGrad.addColorStop(1.0, "#3b66c4");
  ctx.fillStyle = landGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle topographic shading blobs inside continents
  for (let i = 0; i < 240; i++) {
    const cx = hash2(i, 2.7) * width;
    const cy = hash2(i, 7.1) * height;
    const r = 18 + hash2(i, 11.4) * 58;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    const lift = i % 2 === 0;
    g.addColorStop(0, lift ? "rgba(96, 165, 250, 0.16)" : "rgba(7, 17, 45, 0.25)");
    g.addColorStop(1, "rgba(19, 44, 104, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }

  // Subtle interior tactical micro-grid over continents
  ctx.strokeStyle = "rgba(147, 197, 253, 0.1)";
  ctx.lineWidth = 0.7;
  for (let lon = -180; lon <= 180; lon += 5) {
    const x = lonToX(lon, width);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let lat = -80; lat <= 80; lat += 5) {
    const y = latToY(lat, height);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Subtle glowing highway/connection webs linking nearby metro hubs
  ctx.strokeStyle = "rgba(125, 211, 252, 0.28)";
  ctx.lineWidth = 1.1;
  for (let i = 0; i < METROS.length; i++) {
    for (let j = i + 1; j < METROS.length; j++) {
      const dx = METROS[i][0] - METROS[j][0];
      const dy = METROS[i][1] - METROS[j][1];
      if (dx * dx + dy * dy < 420) {
        ctx.beginPath();
        ctx.moveTo(lonToX(METROS[i][0], width), latToY(METROS[i][1], height));
        ctx.lineTo(lonToX(METROS[j][0], width), latToY(METROS[j][1], height));
        ctx.stroke();
      }
    }
  }
  ctx.restore();

  // Razor-crisp bright azure coastlines
  traceContinents(ctx, width, height);
  ctx.strokeStyle = "#93e0ff";
  ctx.lineWidth = 1.85;
  ctx.lineJoin = "round";
  ctx.stroke();

  // Luminous global metro clusters (warm gold/white cores inside royal blue halos)
  for (const [lon, lat] of METROS) {
    const x = lonToX(lon, width);
    const y = latToY(lat, height);
    const halo = ctx.createRadialGradient(x, y, 0, x, y, 20);
    halo.addColorStop(0, "rgba(255, 252, 235, 0.98)");
    halo.addColorStop(0.18, "rgba(147, 219, 255, 0.72)");
    halo.addColorStop(0.5, "rgba(59, 130, 246, 0.26)");
    halo.addColorStop(1, "rgba(37, 99, 235, 0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(x, y, 20, 0, Math.PI * 2);
    ctx.fill();

    // Micro city scatter sparkles around metro
    for (let s = 0; s < 10; s++) {
      const ang = hash2(lon + s, lat) * Math.PI * 2;
      const dist = 3 + hash2(lat, lon + s * 3) * 14;
      const sx = x + Math.cos(ang) * dist;
      const sy = y + Math.sin(ang) * dist * 0.7;
      ctx.fillStyle = s % 3 === 0 ? "rgba(255, 245, 205, 0.7)" : "rgba(147, 197, 253, 0.6)";
      ctx.fillRect(sx, sy, 1.5, 1.5);
    }
  }

  // --- 2. Roughness Map (linear): glossy royal ocean vs matte sculpted continents ---
  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = 1024;
  roughCanvas.height = 512;
  const rctx = roughCanvas.getContext("2d");
  rctx.fillStyle = "#3f3f3f";
  rctx.fillRect(0, 0, 1024, 512);
  traceContinents(rctx, 1024, 512);
  rctx.fillStyle = "#d8d8d8";
  rctx.fill();

  // --- 3. Bump Map (linear): raised continental shelves & mountain ridges ---
  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = 1024;
  bumpCanvas.height = 512;
  const bctx = bumpCanvas.getContext("2d");
  bctx.fillStyle = "#181818";
  bctx.fillRect(0, 0, 1024, 512);
  traceContinents(bctx, 1024, 512);
  bctx.fillStyle = "#888888";
  bctx.fill();
  bctx.strokeStyle = "#cccccc";
  bctx.lineWidth = 2;
  bctx.stroke();

  // Subtle mountain belt ridges (Rockies, Andes, Alps, Himalayas)
  const ridges = [
    [-112, 42, 16, 48], [-70, -25, 10, 52], [10, 46, 20, 8], [86, 31, 34, 14],
  ];
  for (const [lon, lat, rw, rh] of ridges) {
    const x = lonToX(lon, 1024);
    const y = latToY(lat, 512);
    const g = bctx.createRadialGradient(x, y, 0, x, y, Math.max(rw, rh));
    g.addColorStop(0, "rgba(255,255,255,0.85)");
    g.addColorStop(1, "rgba(136,136,136,0)");
    bctx.fillStyle = g;
    bctx.beginPath();
    bctx.ellipse(x, y, rw, rh, 0, 0, Math.PI * 2);
    bctx.fill();
  }

  // --- 4. Procedural Soft Cloud Layer (alpha texture) ---
  const cloudCanvas = document.createElement("canvas");
  cloudCanvas.width = 1024;
  cloudCanvas.height = 512;
  const cctx = cloudCanvas.getContext("2d");
  cctx.clearRect(0, 0, 1024, 512);
  for (let i = 0; i < 150; i++) {
    const cx = hash2(i * 1.7, 5.9) * 1024;
    const cy = 42 + hash2(i * 2.3, 8.2) * 428;
    const rx = 28 + hash2(i, 3.1) * 76;
    const ry = 8 + hash2(i, 6.4) * 18;
    const g = cctx.createRadialGradient(cx, cy, 0, cx, cy, rx);
    g.addColorStop(0, "rgba(220, 238, 255, 0.24)");
    g.addColorStop(0.55, "rgba(165, 210, 255, 0.11)");
    g.addColorStop(1, "rgba(147, 197, 253, 0)");
    cctx.save();
    cctx.translate(cx, cy);
    cctx.scale(1, ry / rx);
    cctx.translate(-cx, -cy);
    cctx.fillStyle = g;
    cctx.beginPath();
    cctx.arc(cx, cy, rx, 0, Math.PI * 2);
    cctx.fill();
    cctx.restore();
  }

  return { colorCanvas, roughCanvas, bumpCanvas, cloudCanvas };
}
