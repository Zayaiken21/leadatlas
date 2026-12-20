// Procedural equirectangular Earth texture generator (zero external 404 assets).
// Coordinates are [longitude, latitude] simplified continental outlines.

export const CONTINENT_POLYGONS = [
  // North America
  [[-168,66],[-162,70],[-140,70],[-124,69],[-110,68],[-95,70],[-82,63],[-76,62],[-65,60],[-56,52],[-60,46],[-66,44],[-70,42],[-74,40],[-76,35],[-80,32],[-81,25],[-83,29],[-90,29],[-97,26],[-96,19],[-90,21],[-87,21],[-88,16],[-83,10],[-79,8],[-84,10],[-92,15],[-100,17],[-105,20],[-110,24],[-114,31],[-117,32],[-122,37],[-124,42],[-124,48],[-130,54],[-138,59],[-148,61],[-156,56],[-162,55],[-166,60]],
  // Greenland
  [[-44,60],[-34,66],[-20,71],[-18,78],[-24,82],[-42,83],[-58,81],[-68,77],[-56,69],[-50,64]],
  // Cuba / Caribbean hint
  [[-84,22],[-79,23],[-74,20],[-77,20],[-81,22]],
  // South America
  [[-79,9],[-74,11],[-68,11],[-60,8],[-51,2],[-49,-1],[-41,-3],[-35,-6],[-38,-14],[-41,-22],[-48,-26],[-53,-34],[-58,-38],[-65,-43],[-68,-54],[-73,-53],[-75,-45],[-72,-36],[-70,-24],[-71,-18],[-78,-12],[-81,-5],[-79,1]],
  // Europe + Scandinavia
  [[-9,37],[-9,43],[-2,44],[3,42],[7,43],[14,45],[12,41],[16,40],[18,41],[20,39],[23,37],[26,41],[28,45],[36,45],[40,48],[44,53],[50,58],[58,64],[52,68],[40,68],[30,70],[24,71],[16,69],[10,64],[5,60],[9,57],[12,55],[10,54],[4,52],[0,50],[-5,48],[-2,44],[-9,37]],
  // UK & Ireland
  [[-6,50],[2,51],[1,53],[-2,56],[-5,58],[-6,55],[-3,52]],
  [[-10,52],[-6,52],[-6,55],[-9,55]],
  // Africa
  [[-17,15],[-16,21],[-10,30],[-6,35],[3,37],[10,37],[12,33],[22,32],[32,31],[36,24],[42,15],[43,12],[51,12],[49,5],[41,-1],[40,-10],[35,-20],[32,-26],[28,-33],[20,-35],[18,-33],[14,-22],[12,-12],[9,-2],[8,4],[2,6],[-4,5],[-11,7]],
  // Madagascar
  [[44,-25],[47,-25],[50,-16],[49,-12],[46,-16],[44,-21]],
  // Asia / Eurasia
  [[26,41],[32,42],[40,41],[44,47],[50,55],[58,68],[74,73],[95,76],[115,74],[136,72],[158,70],[172,66],[164,59],[156,51],[146,56],[140,48],[135,44],[129,40],[126,35],[122,39],[119,35],[121,31],[120,25],[114,22],[108,20],[109,13],[104,10],[100,13],[101,6],[104,2],[98,8],[96,16],[90,22],[85,20],[80,12],[77,8],[72,20],[68,24],[62,25],[56,27],[50,29],[45,28],[40,21],[43,13],[36,19],[34,29],[35,34],[30,36],[26,38]],
  // Japan
  [[130,31],[133,34],[137,35],[141,38],[141,42],[145,44],[140,43],[136,37],[131,34]],
  // Indonesia / SE Asia islands
  [[96,5],[101,2],[105,-5],[102,-4],[98,1]],
  [[106,-6],[114,-8],[115,-7],[107,-5]],
  [[109,1],[116,6],[118,2],[116,-3],[111,-3]],
  // Australia
  [[114,-22],[122,-18],[130,-12],[136,-12],[141,-17],[143,-12],[149,-20],[153,-28],[150,-37],[141,-38],[132,-32],[124,-34],[115,-34],[113,-26]],
  // New Zealand
  [[167,-46],[172,-42],[174,-41],[178,-37],[174,-35],[172,-39],[169,-44]],
  // Antarctica subtle rim
  [[-180,-72],[-140,-73],[-90,-72],[-50,-68],[0,-70],[60,-68],[120,-67],[170,-71],[180,-72],[180,-90],[-180,-90]],
];

function lonToX(lon, w) {
  return ((lon + 180) / 360) * w;
}

function latToY(lat, h) {
  return ((90 - lat) / 180) * h;
}

export function createEarthTextures(maxAnisotropy = 4) {
  const width = 2048;
  const height = 1024;

  // Color map (SRGB)
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = width;
  colorCanvas.height = height;
  const ctx = colorCanvas.getContext("2d");

  // Bathymetric royal-blue ocean gradient
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, height);
  oceanGrad.addColorStop(0.0, "#0b2259");
  oceanGrad.addColorStop(0.22, "#06163e");
  oceanGrad.addColorStop(0.5, "#051133");
  oceanGrad.addColorStop(0.78, "#06163e");
  oceanGrad.addColorStop(1.0, "#0d2864");
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, width, height);

  // Soft ocean depth mottling
  for (let i = 0; i < 42; i++) {
    const cx = ((i * 217) % width);
    const cy = ((i * 149) % height);
    const r = 120 + (i % 5) * 60;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, "rgba(37, 99, 235, 0.08)");
    g.addColorStop(1, "rgba(5, 17, 51, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }

  // Subtle latitude / longitude graticule
  ctx.strokeStyle = "rgba(96, 165, 250, 0.14)";
  ctx.lineWidth = 1;
  for (let lon = -180; lon <= 180; lon += 15) {
    const x = lonToX(lon, width);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    const y = latToY(lat, height);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Equator subtle accent
  ctx.strokeStyle = "rgba(125, 211, 252, 0.24)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, height / 2);
  ctx.lineTo(width, height / 2);
  ctx.stroke();

  // Roughness map (linear): shiny ocean (~0.32), matte land (~0.78)
  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = 1024;
  roughCanvas.height = 512;
  const rctx = roughCanvas.getContext("2d");
  rctx.fillStyle = "#525252";
  rctx.fillRect(0, 0, 1024, 512);

  // Landmasses with sapphire coast glow + rich deep cobalt fill
  const drawPolygons = (targetCtx, tw, th) => {
    targetCtx.beginPath();
    for (const poly of CONTINENT_POLYGONS) {
      poly.forEach(([lon, lat], i) => {
        const x = lonToX(lon, tw);
        const y = latToY(lat, th);
        if (i === 0) targetCtx.moveTo(x, y);
        else targetCtx.lineTo(x, y);
      });
      targetCtx.closePath();
    }
  };

  // Outer coastal aura
  ctx.save();
  drawPolygons(ctx, width, height);
  ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
  ctx.lineWidth = 8;
  ctx.lineJoin = "round";
  ctx.stroke();
  ctx.restore();

  // Land fill
  const landGrad = ctx.createLinearGradient(0, 0, 0, height);
  landGrad.addColorStop(0.0, "#1d3d85");
  landGrad.addColorStop(0.5, "#152f6d");
  landGrad.addColorStop(1.0, "#234a9c");
  drawPolygons(ctx, width, height);
  ctx.fillStyle = landGrad;
  ctx.fill();

  // Crisp bright coastlines
  ctx.strokeStyle = "#7dd3fc";
  ctx.lineWidth = 1.6;
  ctx.lineJoin = "round";
  ctx.stroke();

  // Roughness landmass fill
  drawPolygons(rctx, 1024, 512);
  rctx.fillStyle = "#cfcfcf";
  rctx.fill();

  // Subtle city-light glow clusters at major global metro regions
  const metros = [
    [-74.0, 40.7], [-87.6, 41.9], [-118.2, 34.0], [-122.4, 37.8], [-80.2, 25.8],
    [-79.4, 43.7], [-95.4, 29.8], [-77.0, 38.9], [-71.1, 42.4], [-99.1, 19.4],
    [-46.6, -23.6], [-58.4, -34.6], [-0.1, 51.5], [2.3, 48.9], [13.4, 52.5],
    [12.5, 41.9], [-3.7, 40.4], [4.9, 52.4], [37.6, 55.8], [55.3, 25.2],
    [72.8, 19.1], [77.2, 28.6], [103.8, 1.3], [114.2, 22.3], [121.5, 31.2],
    [116.4, 39.9], [139.7, 35.7], [127.0, 37.6], [151.2, -33.9], [144.9, -37.8],
    [31.2, 30.0], [3.4, 6.5], [28.0, -26.2],
  ];
  for (const [lon, lat] of metros) {
    const x = lonToX(lon, width);
    const y = latToY(lat, height);
    const g = ctx.createRadialGradient(x, y, 0, x, y, 14);
    g.addColorStop(0, "rgba(186, 230, 253, 0.9)");
    g.addColorStop(0.35, "rgba(96, 165, 250, 0.35)");
    g.addColorStop(1, "rgba(37, 99, 235, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, 14, 0, Math.PI * 2);
    ctx.fill();
  }

  return { colorCanvas, roughCanvas, maxAnisotropy };
}
