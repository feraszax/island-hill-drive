import * as THREE from "three";

export interface CityTextureSet {
  highwayAsphalt: THREE.CanvasTexture;
  asphaltRoughness: THREE.CanvasTexture;
  asphaltBump: THREE.CanvasTexture;
  curbStripe: THREE.CanvasTexture;
  sunGlow: THREE.CanvasTexture;
  asphaltStreet: THREE.CanvasTexture;
  intersection: THREE.CanvasTexture;
  roundaboutRing: THREE.CanvasTexture;
  crosswalk: THREE.CanvasTexture;
  parkingLot: THREE.CanvasTexture;
  skyscraperGlass: THREE.CanvasTexture;
  apartmentBrick: THREE.CanvasTexture;
  shopFront: THREE.CanvasTexture;
  signSpeed: THREE.CanvasTexture;
  signChevron: THREE.CanvasTexture;
  signRoundabout: THREE.CanvasTexture;
  signCity: THREE.CanvasTexture;
  garageFloor: THREE.CanvasTexture;
  garageWall: THREE.CanvasTexture;
  garageDoorPanel: THREE.CanvasTexture;
  garageDoorWindowPanel: THREE.CanvasTexture;
  garageToolbox: THREE.CanvasTexture;
  garageFridge: THREE.CanvasTexture;
  garageSign: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  return [canvas, ctx];
}

function finalizeTex(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  colorSpace: THREE.ColorSpace = THREE.SRGBColorSpace,
  anisotropy = 8,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = colorSpace;
  tex.wrapS = repeatX > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeatY > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function fillAsphaltNoise(ctx: CanvasRenderingContext2D, w: number, h: number, base = "#32363b") {
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 6500; i++) {
    const x = (i * 73 + (i % 13) * 11) % w;
    const y = (i * 137 + Math.floor(i / 7) * 19) % h;
    ctx.fillStyle = i % 3 === 0 ? "rgba(255,255,255,0.045)" : "rgba(0,0,0,0.08)";
    ctx.fillRect(x, y, 2, 2);
  }
}

export function createCityTextures(): CityTextureSet {
  // 0A. Wide 4-lane Forza-style highway asphalt (U across width, V along road)
  const [hwC, hwCtx] = makeCanvas(512, 512);
  fillAsphaltNoise(hwCtx, 512, 512, "#2f3338");
  // Subtle dark rubber tire-wear bands along the 4 lanes
  const laneCenters = [64, 192, 320, 448];
  for (const cx of laneCenters) {
    hwCtx.fillStyle = "rgba(18, 20, 22, 0.26)";
    hwCtx.fillRect(cx - 28, 0, 18, 512);
    hwCtx.fillRect(cx + 10, 0, 18, 512);
  }
  // Crisp outer white shoulder edge lines
  hwCtx.fillStyle = "#f1f5f9";
  hwCtx.fillRect(10, 0, 7, 512);
  hwCtx.fillRect(495, 0, 7, 512);
  // Dashed white lane dividers between lanes 1-2 and lanes 3-4
  hwCtx.fillStyle = "#e2e8f0";
  for (let y = 18; y < 512; y += 64) {
    hwCtx.fillRect(130, y, 7, 34);
    hwCtx.fillRect(375, y, 7, 34);
  }
  // Double solid golden-yellow highway center median lines
  hwCtx.fillStyle = "#f59e0b";
  hwCtx.fillRect(247, 0, 6, 512);
  hwCtx.fillRect(259, 0, 6, 512);
  const highwayAsphalt = finalizeTex(hwC, 1, 1, THREE.SRGBColorSpace, 16);
  highwayAsphalt.wrapT = THREE.RepeatWrapping;

  // 0B. Linear asphalt roughness map (glossy worn tire tracks vs matte coarse aggregate)
  const [rC, rCtx] = makeCanvas(256, 256);
  rCtx.fillStyle = "#c8c8c8";
  rCtx.fillRect(0, 0, 256, 256);
  // Polished lower-roughness tire track bands catch low golden-hour sun reflections
  for (const lx of [32, 96, 160, 224]) {
    rCtx.fillStyle = "#767676";
    rCtx.fillRect(lx - 15, 0, 10, 256);
    rCtx.fillRect(lx + 5, 0, 10, 256);
  }
  for (let i = 0; i < 6000; i++) {
    const x = (i * 53 + (i % 17) * 7) % 256;
    const y = (i * 97 + Math.floor(i / 5) * 13) % 256;
    rCtx.fillStyle = i % 2 === 0 ? "rgba(255,255,255,0.16)" : "rgba(45,45,45,0.22)";
    rCtx.fillRect(x, y, 2, 2);
  }
  const asphaltRoughness = finalizeTex(rC, 1, 1, THREE.NoColorSpace, 16);
  asphaltRoughness.wrapS = THREE.RepeatWrapping;
  asphaltRoughness.wrapT = THREE.RepeatWrapping;

  // 0C. Linear asphalt aggregate bump map
  const [bC, bCtx] = makeCanvas(256, 256);
  bCtx.fillStyle = "#808080";
  bCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 9000; i++) {
    const x = (i * 89 + (i % 11) * 5) % 256;
    const y = (i * 131 + Math.floor(i / 9) * 17) % 256;
    bCtx.fillStyle = i % 2 === 0 ? "#b8b8b8" : "#4a4a4a";
    bCtx.fillRect(x, y, 2, 2);
  }
  const asphaltBump = finalizeTex(bC, 1, 1, THREE.NoColorSpace, 16);
  asphaltBump.wrapS = THREE.RepeatWrapping;
  asphaltBump.wrapT = THREE.RepeatWrapping;

  // 0D. Red-and-white highway racing shoulder curb texture
  const [cuC, cuCtx] = makeCanvas(128, 256);
  cuCtx.fillStyle = "#dc2626";
  cuCtx.fillRect(0, 0, 128, 128);
  cuCtx.fillStyle = "#f8fafc";
  cuCtx.fillRect(0, 128, 128, 128);
  // Subtle concrete edge shading
  cuCtx.fillStyle = "rgba(0,0,0,0.14)";
  cuCtx.fillRect(0, 0, 10, 256);
  cuCtx.fillRect(118, 0, 10, 256);
  const curbStripe = finalizeTex(cuC, 1, 1, THREE.SRGBColorSpace, 8);
  curbStripe.wrapT = THREE.RepeatWrapping;

  // 0E. Glowing sun corona sprite gradient
  const [sgC, sgCtx] = makeCanvas(256, 256);
  const sgGrad = sgCtx.createRadialGradient(128, 128, 4, 128, 128, 126);
  sgGrad.addColorStop(0, "rgba(255, 253, 240, 1)");
  sgGrad.addColorStop(0.22, "rgba(255, 224, 150, 0.92)");
  sgGrad.addColorStop(0.5, "rgba(255, 175, 82, 0.36)");
  sgGrad.addColorStop(1, "rgba(255, 150, 50, 0)");
  sgCtx.fillStyle = sgGrad;
  sgCtx.fillRect(0, 0, 256, 256);
  const sunGlow = finalizeTex(sgC, 1, 1, THREE.SRGBColorSpace, 4);

  // 1. Two-lane city street strip (U along width, V along road length)
  const [stC, stCtx] = makeCanvas(256, 512);
  fillAsphaltNoise(stCtx, 256, 512);
  // Subtle sidewalk curbs at edges
  stCtx.fillStyle = "#9da3a8";
  stCtx.fillRect(0, 0, 12, 512);
  stCtx.fillRect(244, 0, 12, 512);
  stCtx.fillStyle = "#e5e7eb";
  stCtx.fillRect(16, 0, 5, 512);
  stCtx.fillRect(235, 0, 5, 512);
  // Dashed white centerline
  stCtx.fillStyle = "#f4f4f5";
  for (let y = 16; y < 512; y += 64) {
    stCtx.fillRect(124, y, 8, 36);
  }
  const asphaltStreet = finalizeTex(stC, 1, 1);
  asphaltStreet.wrapT = THREE.RepeatWrapping;

  // 2. 4-way intersection with zebra crosswalks on all 4 arms
  const [inC, inCtx] = makeCanvas(512, 512);
  fillAsphaltNoise(inCtx, 512, 512);
  // Stop bars & crosswalk stripes on all 4 sides
  inCtx.fillStyle = "#f4f4f5";
  const stripeCount = 8;
  for (let i = 0; i < stripeCount; i++) {
    const offset = 56 + i * 52;
    // Top & Bottom crosswalks
    inCtx.fillRect(offset, 18, 28, 64);
    inCtx.fillRect(offset, 430, 28, 64);
    // Left & Right crosswalks
    inCtx.fillRect(18, offset, 64, 28);
    inCtx.fillRect(430, offset, 64, 28);
  }
  // Stop bars
  inCtx.fillRect(262, 92, 198, 8);
  inCtx.fillRect(52, 412, 198, 8);
  inCtx.fillRect(92, 52, 8, 198);
  inCtx.fillRect(412, 262, 8, 198);
  // Subtle guide arcs
  inCtx.strokeStyle = "rgba(255,255,255,0.22)";
  inCtx.lineWidth = 4;
  inCtx.setLineDash([14, 14]);
  inCtx.strokeRect(256, 256, 1, 1);
  const intersection = finalizeTex(inC);

  // 3. Roundabout circular ring texture (radial U or planar square)
  const [rbC, rbCtx] = makeCanvas(512, 512);
  fillAsphaltNoise(rbCtx, 512, 512);
  rbCtx.strokeStyle = "#f4f4f5";
  rbCtx.lineWidth = 6;
  rbCtx.setLineDash([22, 18]);
  rbCtx.beginPath();
  rbCtx.arc(256, 256, 185, 0, Math.PI * 2);
  rbCtx.stroke();
  rbCtx.setLineDash([]);
  rbCtx.lineWidth = 5;
  rbCtx.strokeStyle = "#cbd5e1";
  rbCtx.beginPath();
  rbCtx.arc(256, 256, 245, 0, Math.PI * 2);
  rbCtx.stroke();
  rbCtx.beginPath();
  rbCtx.arc(256, 256, 125, 0, Math.PI * 2);
  rbCtx.stroke();
  const roundaboutRing = finalizeTex(rbC);

  // 4. Standalone crosswalk strip
  const [cwC, cwCtx] = makeCanvas(256, 128);
  fillAsphaltNoise(cwCtx, 256, 128);
  cwCtx.fillStyle = "#f8fafc";
  for (let x = 18; x < 240; x += 32) {
    cwCtx.fillRect(x, 16, 18, 96);
  }
  const crosswalk = finalizeTex(cwC);

  // 5. Parking lot with painted bays & driving aisles
  const [pkC, pkCtx] = makeCanvas(512, 512);
  fillAsphaltNoise(pkCtx, 512, 512, "#34383d");
  pkCtx.strokeStyle = "#e2e8f0";
  pkCtx.lineWidth = 4;
  // Top row stalls
  for (let x = 32; x <= 480; x += 48) {
    pkCtx.beginPath();
    pkCtx.moveTo(x, 20);
    pkCtx.lineTo(x, 125);
    pkCtx.stroke();
  }
  pkCtx.strokeRect(32, 20, 448, 105);
  // Center double row stalls
  for (let x = 80; x <= 432; x += 44) {
    pkCtx.beginPath();
    pkCtx.moveTo(x, 210);
    pkCtx.lineTo(x, 305);
    pkCtx.stroke();
  }
  pkCtx.beginPath();
  pkCtx.moveTo(80, 257);
  pkCtx.lineTo(432, 257);
  pkCtx.stroke();
  // Bottom row stalls
  for (let x = 32; x <= 480; x += 48) {
    pkCtx.beginPath();
    pkCtx.moveTo(x, 387);
    pkCtx.lineTo(x, 492);
    pkCtx.stroke();
  }
  pkCtx.strokeRect(32, 387, 448, 105);
  // Landscaped green divider accents
  pkCtx.fillStyle = "#4d7c2b";
  pkCtx.fillRect(36, 206, 40, 102);
  pkCtx.fillRect(436, 206, 40, 102);
  const parkingLot = finalizeTex(pkC);

  // 6. Skyscraper glass curtain-wall with lit & reflective windows
  const [skC, skCtx] = makeCanvas(512, 512);
  skCtx.fillStyle = "#1c2a3a";
  skCtx.fillRect(0, 0, 512, 512);
  for (let row = 0; row < 16; row++) {
    for (let col = 0; col < 12; col++) {
      const seed = (row * 31 + col * 17) % 11;
      if (seed < 3) skCtx.fillStyle = "#ffd98e";
      else if (seed < 6) skCtx.fillStyle = "#6ca6cd";
      else if (seed < 9) skCtx.fillStyle = "#3f6a8c";
      else skCtx.fillStyle = "#263c52";
      skCtx.fillRect(10 + col * 42, 8 + row * 32, 30, 22);
    }
  }
  const skyscraperGlass = finalizeTex(skC, 1, 2);

  // 7. Apartment brick facade with warm lit windows
  const [apC, apCtx] = makeCanvas(512, 512);
  apCtx.fillStyle = "#b59d84";
  apCtx.fillRect(0, 0, 512, 512);
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const lit = (row * 13 + col * 7) % 5 < 2;
      apCtx.fillStyle = "#4a3f37";
      apCtx.fillRect(14 + col * 62, 14 + row * 62, 36, 40);
      apCtx.fillStyle = lit ? "#ffe19c" : "#516578";
      apCtx.fillRect(18 + col * 62, 18 + row * 62, 28, 32);
    }
  }
  const apartmentBrick = finalizeTex(apC, 1, 1);

  // 8. Shop / retail commercial front
  const [shC, shCtx] = makeCanvas(512, 256);
  shCtx.fillStyle = "#d9d2c5";
  shCtx.fillRect(0, 0, 512, 256);
  // Awning stripe
  shCtx.fillStyle = "#c2410c";
  shCtx.fillRect(0, 88, 512, 28);
  for (let x = 0; x < 512; x += 48) {
    shCtx.fillStyle = "#fff7ed";
    shCtx.fillRect(x, 88, 24, 28);
  }
  // Large lit shop windows
  for (let x = 24; x < 480; x += 116) {
    shCtx.fillStyle = "#293548";
    shCtx.fillRect(x, 128, 92, 108);
    shCtx.fillStyle = "#fef08a";
    shCtx.fillRect(x + 6, 134, 80, 96);
  }
  // Upper windows
  for (let x = 36; x < 480; x += 80) {
    shCtx.fillStyle = "#475569";
    shCtx.fillRect(x, 22, 44, 46);
  }
  const shopFront = finalizeTex(shC);

  // 9. Speed Limit 80 Sign
  const [spC, spCtx] = makeCanvas(128, 128);
  spCtx.fillStyle = "#ffffff";
  spCtx.fillRect(0, 0, 128, 128);
  spCtx.strokeStyle = "#dc2626";
  spCtx.lineWidth = 14;
  spCtx.beginPath();
  spCtx.arc(64, 64, 52, 0, Math.PI * 2);
  spCtx.stroke();
  spCtx.fillStyle = "#111827";
  spCtx.font = "bold 48px sans-serif";
  spCtx.textAlign = "center";
  spCtx.textBaseline = "middle";
  spCtx.fillText("80", 64, 67);
  const signSpeed = finalizeTex(spC);

  // 10. Curve Chevron Sign
  const [chC, chCtx] = makeCanvas(128, 128);
  chCtx.fillStyle = "#facc15";
  chCtx.fillRect(0, 0, 128, 128);
  chCtx.strokeStyle = "#111827";
  chCtx.lineWidth = 18;
  chCtx.lineCap = "square";
  chCtx.beginPath();
  chCtx.moveTo(36, 22);
  chCtx.lineTo(88, 64);
  chCtx.lineTo(36, 106);
  chCtx.stroke();
  const signChevron = finalizeTex(chC);

  // 11. Roundabout Sign
  const [raC, raCtx] = makeCanvas(128, 128);
  raCtx.fillStyle = "#1d4ed8";
  raCtx.fillRect(0, 0, 128, 128);
  raCtx.strokeStyle = "#ffffff";
  raCtx.lineWidth = 10;
  raCtx.setLineDash([20, 10]);
  raCtx.beginPath();
  raCtx.arc(64, 64, 34, 0, Math.PI * 2);
  raCtx.stroke();
  const signRoundabout = finalizeTex(raC);

  // 12. Highway City Center directional sign
  const [ciC, ciCtx] = makeCanvas(256, 128);
  ciCtx.fillStyle = "#15803d";
  ciCtx.fillRect(0, 0, 256, 128);
  ciCtx.strokeStyle = "#ffffff";
  ciCtx.lineWidth = 6;
  ciCtx.strokeRect(8, 8, 240, 112);
  ciCtx.fillStyle = "#ffffff";
  ciCtx.font = "bold 28px sans-serif";
  ciCtx.textAlign = "center";
  ciCtx.fillText("CITY CENTER", 128, 54);
  ciCtx.font = "bold 24px sans-serif";
  ciCtx.fillText("← EXIT", 128, 92);
  const signCity = finalizeTex(ciC);

  // 13. Garage stained concrete workshop floor
  const [gfC, gfCtx] = makeCanvas(512, 512);
  gfCtx.fillStyle = "#53585b";
  gfCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 8500; i++) {
    const x = (i * 67 + (i % 19) * 9) % 512;
    const y = (i * 113 + Math.floor(i / 11) * 13) % 512;
    gfCtx.fillStyle = i % 3 === 0 ? "rgba(255,255,255,0.04)" : "rgba(18,20,22,0.09)";
    gfCtx.fillRect(x, y, 3, 3);
  }
  // Concrete slab expansion seams
  gfCtx.strokeStyle = "rgba(24,26,28,0.45)";
  gfCtx.lineWidth = 4;
  for (const p of [128, 256, 384]) {
    gfCtx.beginPath();
    gfCtx.moveTo(p, 0);
    gfCtx.lineTo(p, 512);
    gfCtx.stroke();
    gfCtx.beginPath();
    gfCtx.moveTo(0, p);
    gfCtx.lineTo(512, p);
    gfCtx.stroke();
  }
  // Subtle dark center oil stain + safety bay corner yellow stripes
  const oilGrad = gfCtx.createRadialGradient(256, 265, 10, 256, 265, 115);
  oilGrad.addColorStop(0, "rgba(18, 20, 22, 0.42)");
  oilGrad.addColorStop(0.65, "rgba(30, 32, 34, 0.2)");
  oilGrad.addColorStop(1, "rgba(30, 32, 34, 0)");
  gfCtx.fillStyle = oilGrad;
  gfCtx.fillRect(120, 130, 272, 272);
  gfCtx.strokeStyle = "rgba(250, 204, 21, 0.52)";
  gfCtx.lineWidth = 6;
  gfCtx.strokeRect(118, 72, 276, 368);
  const garageFloor = finalizeTex(gfC, 1, 1, THREE.SRGBColorSpace, 8);

  // 14. Garage ribbed slate wall siding
  const [gwC, gwCtx] = makeCanvas(256, 256);
  gwCtx.fillStyle = "#5c6268";
  gwCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 16) {
    gwCtx.fillStyle = "rgba(255,255,255,0.06)";
    gwCtx.fillRect(0, y, 256, 5);
    gwCtx.fillStyle = "rgba(0,0,0,0.16)";
    gwCtx.fillRect(0, y + 11, 256, 5);
  }
  const garageWall = finalizeTex(gwC, 3, 2, THREE.SRGBColorSpace, 4);

  // 15. Garage segmented roll-up door panel
  const makeDoorPanel = (withWindows: boolean) => {
    const [dpC, dpCtx] = makeCanvas(512, 128);
    dpCtx.fillStyle = "#6c7379";
    dpCtx.fillRect(0, 0, 512, 128);
    dpCtx.strokeStyle = "#1f2428";
    dpCtx.lineWidth = 8;
    dpCtx.strokeRect(4, 4, 504, 120);
    // Horizontal steel corrugations
    for (let y = 24; y < 110; y += 22) {
      dpCtx.fillStyle = "rgba(255,255,255,0.08)";
      dpCtx.fillRect(10, y, 492, 4);
      dpCtx.fillStyle = "rgba(0,0,0,0.18)";
      dpCtx.fillRect(10, y + 8, 492, 4);
    }
    // Black steel hinges along joints
    dpCtx.fillStyle = "#11161a";
    for (const hx of [28, 168, 326, 466]) {
      dpCtx.fillRect(hx, 6, 18, 22);
      dpCtx.fillRect(hx, 100, 18, 22);
    }
    if (withWindows) {
      for (const wx of [106, 336]) {
        dpCtx.fillStyle = "#111827";
        dpCtx.fillRect(wx - 4, 24, 78, 56);
        const wGrad = dpCtx.createLinearGradient(wx, 28, wx + 70, 76);
        wGrad.addColorStop(0, "#bae6fd");
        wGrad.addColorStop(0.5, "#334155");
        wGrad.addColorStop(1, "#fef08a");
        dpCtx.fillStyle = wGrad;
        dpCtx.fillRect(wx, 28, 70, 48);
      }
    }
    return finalizeTex(dpC, 1, 1, THREE.SRGBColorSpace, 8);
  };
  const garageDoorPanel = makeDoorPanel(false);
  const garageDoorWindowPanel = makeDoorPanel(true);

  // 16. Red mechanic rolling tool cabinet front
  const [tbC, tbCtx] = makeCanvas(256, 256);
  tbCtx.fillStyle = "#b91c1c";
  tbCtx.fillRect(0, 0, 256, 256);
  tbCtx.strokeStyle = "#450a0a";
  tbCtx.lineWidth = 6;
  tbCtx.strokeRect(4, 4, 248, 248);
  for (let row = 0; row < 5; row++) {
    const y = 16 + row * 46;
    tbCtx.fillStyle = "#991b1b";
    tbCtx.fillRect(14, y, 228, 38);
    tbCtx.fillStyle = "#e2e8f0";
    tbCtx.fillRect(34, y + 6, 188, 7);
  }
  const garageToolbox = finalizeTex(tbC);

  // 17. Cream retro garage fridge covered with colorful decals & stickers
  const [frC, frCtx] = makeCanvas(256, 512);
  frCtx.fillStyle = "#dcd2bd";
  frCtx.fillRect(0, 0, 256, 512);
  frCtx.fillStyle = "#8c8270";
  frCtx.fillRect(0, 178, 256, 7);
  frCtx.fillStyle = "#cbd5e1";
  frCtx.fillRect(24, 96, 14, 58);
  frCtx.fillRect(24, 206, 14, 86);
  const stickerColors = ["#ef4444", "#eab308", "#2563eb", "#10b981", "#f97316", "#f8fafc"];
  for (let i = 0; i < 22; i++) {
    const sx = 32 + ((i * 59) % 168);
    const sy = 36 + ((i * 83) % 410);
    if (Math.abs(sy - 180) < 16) continue;
    frCtx.fillStyle = stickerColors[i % stickerColors.length]!;
    frCtx.fillRect(sx, sy, 22 + (i % 3) * 8, 12 + (i % 2) * 8);
  }
  const garageFridge = finalizeTex(frC);

  // 18. Exterior Custom Garage Neon Fascia Signboard
  const [gsC, gsCtx] = makeCanvas(512, 128);
  gsCtx.fillStyle = "#0f172a";
  gsCtx.fillRect(0, 0, 512, 128);
  gsCtx.strokeStyle = "#f59e0b";
  gsCtx.lineWidth = 6;
  gsCtx.strokeRect(8, 8, 496, 112);
  gsCtx.fillStyle = "#f8fafc";
  gsCtx.font = "900 44px sans-serif";
  gsCtx.textAlign = "center";
  gsCtx.textBaseline = "middle";
  gsCtx.fillText("CUSTOM GARAGE", 256, 50);
  gsCtx.fillStyle = "#4ade80";
  gsCtx.font = "bold 22px sans-serif";
  gsCtx.fillText("PAINT · TINT · STANCE · TUNING", 256, 94);
  const garageSign = finalizeTex(gsC);

  return {
    highwayAsphalt,
    asphaltRoughness,
    asphaltBump,
    curbStripe,
    sunGlow,
    asphaltStreet,
    intersection,
    roundaboutRing,
    crosswalk,
    parkingLot,
    skyscraperGlass,
    apartmentBrick,
    shopFront,
    signSpeed,
    signChevron,
    signRoundabout,
    signCity,
    garageFloor,
    garageWall,
    garageDoorPanel,
    garageDoorWindowPanel,
    garageToolbox,
    garageFridge,
    garageSign,
    dispose() {
      highwayAsphalt.dispose();
      asphaltRoughness.dispose();
      asphaltBump.dispose();
      curbStripe.dispose();
      sunGlow.dispose();
      asphaltStreet.dispose();
      intersection.dispose();
      roundaboutRing.dispose();
      crosswalk.dispose();
      parkingLot.dispose();
      skyscraperGlass.dispose();
      apartmentBrick.dispose();
      shopFront.dispose();
      signSpeed.dispose();
      signChevron.dispose();
      signRoundabout.dispose();
      signCity.dispose();
      garageFloor.dispose();
      garageWall.dispose();
      garageDoorPanel.dispose();
      garageDoorWindowPanel.dispose();
      garageToolbox.dispose();
      garageFridge.dispose();
      garageSign.dispose();
    },
  };
}
