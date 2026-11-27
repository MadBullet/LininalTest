import * as THREE from 'three';
import { mulberry32, valueNoise2D, clamp } from '../math/SeededRandom';

export interface PBRTextureSet {
  map: THREE.CanvasTexture | THREE.DataTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
}

export interface ProceduralTextureLibrary {
  paper: PBRTextureSet;
  paperEdges: PBRTextureSet;
  bookcase: PBRTextureSet;
  ceilingBooks: PBRTextureSet;
  wood: PBRTextureSet;
  marble: PBRTextureSet;
  bookProp: PBRTextureSet;
  catalogCabinet: PBRTextureSet;
  sectorPlaques: THREE.CanvasTexture[];
  glowSprite: THREE.CanvasTexture;
  flashlightCookie: THREE.CanvasTexture;
  dustMote: THREE.CanvasTexture;
  dispose: () => void;
}

function heightToNormalAndRoughness(
  height: Float32Array,
  rough: Float32Array,
  size: number,
  strength: number,
  maxAnisotropy: number
): { normalMap: THREE.DataTexture; roughnessMap: THREE.DataTexture } {
  const mask = size - 1;
  const normData = new Uint8Array(size * size * 4);
  const roughData = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const ym1 = (y - 1) & mask;
    const yp1 = (y + 1) & mask;
    for (let x = 0; x < size; x++) {
      const xm1 = (x - 1) & mask;
      const xp1 = (x + 1) & mask;

      const tl = height[ym1 * size + xm1];
      const t = height[ym1 * size + x];
      const tr = height[ym1 * size + xp1];
      const l = height[y * size + xm1];
      const r = height[y * size + xp1];
      const bl = height[yp1 * size + xm1];
      const b = height[yp1 * size + x];
      const br = height[yp1 * size + xp1];

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      const idx4 = (y * size + x) * 4;
      normData[idx4] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      normData[idx4 + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      normData[idx4 + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      normData[idx4 + 3] = 255;

      const rv = Math.round(clamp(rough[y * size + x], 0.04, 1.0) * 255);
      roughData[idx4] = rv;
      roughData[idx4 + 1] = rv;
      roughData[idx4 + 2] = rv;
      roughData[idx4 + 3] = 255;
    }
  }

  const normalMap = new THREE.DataTexture(normData, size, size, THREE.RGBAFormat);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.anisotropy = maxAnisotropy;
  normalMap.needsUpdate = true;

  const roughnessMap = new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.generateMipmaps = true;
  roughnessMap.minFilter = THREE.LinearMipmapLinearFilter;
  roughnessMap.magFilter = THREE.LinearFilter;
  roughnessMap.anisotropy = maxAnisotropy;
  roughnessMap.needsUpdate = true;

  return { normalMap, roughnessMap };
}

function configureColorTexture(tex: THREE.CanvasTexture, maxAnisotropy: number): THREE.CanvasTexture {
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

// Grounded, desaturated, photorealistic archival book palette matching photos 2, 3, 4 & 5:
// Natural vellum/ivory, charcoal, slate, muted olive, raw umber, faded oxblood, dusty linen
const BOOK_PALETTE: Array<[number, number, number]> = [
  [158, 148, 132], // Aged parchment / ivory spine
  [136, 126, 110], // Dusty linen vellum
  [34, 37, 40],    // Deep charcoal cloth
  [54, 43, 34],    // Desaturated dark walnut leather
  [44, 58, 68],    // Muted slate-Prussian blue
  [84, 44, 38],    // Faded archival oxblood
  [58, 63, 50],    // Dusty sage-olive buckram
  [96, 78, 58],    // Weathered tan calfskin
  [48, 50, 54],    // Graphite folio
  [116, 98, 78],   // Warm oatmeal paperboard
  [26, 28, 31],    // Near-black tome
  [76, 56, 46],    // Muted russet-umber
  [172, 165, 152], // Pale cream paper-edge / white binding
];

function createBookcaseTextures(maxAnisotropy: number): PBRTextureSet {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const rng = mulberry32(918279);

  const numShelves = 5;
  const shelfRowsH = size / numShelves;
  const plankThick = 19;
  const numBays = 3; // 3 distinct cubby bays per tile -> richer variety & realistic dividers!
  const bayW = size / numBays;
  const stileHalfW = 11;

  // 1. Dark shadowed wooden back-panel inside shelf cavities
  for (let y = 0; y < size; y++) {
    const rowLocalY = (y % shelfRowsH) / shelfRowsH;
    // Deep contact shadow right under upper shelf plank
    const backAO = clamp(0.35 + rowLocalY * 0.75, 0.35, 1.0);
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const n = valueNoise2D(x * 0.06, y * 0.14, 17);
      data[idx * 4] = Math.round((18 + n * 11) * backAO);
      data[idx * 4 + 1] = Math.round((15 + n * 9) * backAO);
      data[idx * 4 + 2] = Math.round((12 + n * 7) * backAO);
      data[idx * 4 + 3] = 255;
      height[idx] = 0.05;
      rough[idx] = 0.90;
    }
  }

  // 2. Populate realistic books: vertical rows, partial bays with empty wood gap, leaning books, & horizontal stacks!
  for (let row = 0; row < numShelves; row++) {
    const rowTop = Math.floor(row * shelfRowsH);
    const rowBottom = Math.floor((row + 1) * shelfRowsH) - plankThick;

    for (let bay = 0; bay < numBays; bay++) {
      const xStart = Math.floor(bay * bayW) + stileHalfW;
      const xEnd = Math.floor((bay + 1) * bayW) - stileHalfW;
      const bayRoll = rng();

      // ~18% of cubbies leave an authentic empty dark space on one side (like right column of Photo 2!)
      const fillEnd =
        bayRoll < 0.18
          ? xStart + Math.floor((xEnd - xStart) * (0.48 + rng() * 0.30))
          : xEnd;

      let cursorX = xStart;

      // ~16% chance to start or end cubby with a horizontal stack of lying books!
      if (bayRoll > 0.82 && fillEnd - cursorX > 95) {
        const stackW = Math.floor(68 + rng() * 34);
        const numStacked = 3 + Math.floor(rng() * 3);
        let curStackY = rowBottom;
        for (let sb = 0; sb < numStacked; sb++) {
          const bh = Math.floor(15 + rng() * 12);
          if (curStackY - bh < rowTop + 26) break;
          const bCol = BOOK_PALETTE[Math.floor(rng() * BOOK_PALETTE.length)];
          const insetX = Math.floor(rng() * 8);
          for (let y = curStackY - bh; y < curStackY; y++) {
            const v = (y - (curStackY - bh)) / Math.max(1, bh - 1);
            const curve = Math.sin(v * Math.PI);
            const isSeam = y === curStackY - bh || y === curStackY - 1;
            for (let x = cursorX + insetX; x < cursorX + stackW - insetX; x++) {
              const idx = y * size + x;
              const shade = (isSeam ? 0.42 : 0.68 + 0.32 * curve) * 0.88;
              data[idx * 4] = clamp(Math.round(bCol[0] * shade), 8, 225);
              data[idx * 4 + 1] = clamp(Math.round(bCol[1] * shade), 8, 220);
              data[idx * 4 + 2] = clamp(Math.round(bCol[2] * shade), 8, 210);
              height[idx] = isSeam ? 0.20 : 0.56 + curve * 0.12;
              rough[idx] = 0.65;
            }
          }
          curStackY -= bh;
        }
        cursorX += stackW + 3;
      }

      while (cursorX < fillEnd - 5) {
        const bookW = Math.min(fillEnd - cursorX, Math.floor(9 + rng() * 17));
        if (bookW < 6) break;

        const baseColor = BOOK_PALETTE[Math.floor(rng() * BOOK_PALETTE.length)];
        const toneVar = 0.80 + rng() * 0.36;
        const rBase = clamp(baseColor[0] * toneVar, 14, 215);
        const gBase = clamp(baseColor[1] * toneVar, 13, 210);
        const bBase = clamp(baseColor[2] * toneVar, 12, 200);

        const topGap = Math.floor(12 + rng() * 38);
        const bookTop = rowTop + topGap;
        const spineDepth = 0.40 + rng() * 0.36;
        const bookRough = 0.52 + rng() * 0.36;

        const hasSubtleRibs = rng() < 0.48;
        const band1Y = bookTop + Math.floor((rowBottom - bookTop) * (0.18 + rng() * 0.08));
        const band2Y = bookTop + Math.floor((rowBottom - bookTop) * (0.78 + rng() * 0.08));
        const hasLabelPatch = rng() < 0.24;
        const patchTop = bookTop + Math.floor((rowBottom - bookTop) * 0.22);
        const patchBot = bookTop + Math.floor((rowBottom - bookTop) * 0.38);
        const patchDark = rng() < 0.55;

        // Slight lean if last book before an empty space!
        const isLastLeaning = fillEnd < xEnd && cursorX + bookW >= fillEnd - 6;
        const leanSlope = isLastLeaning ? 0.14 : 0.0;

        for (let y = bookTop; y < rowBottom; y++) {
          const distFromTop = y - rowTop;
          const cavityAO = clamp(0.36 + (distFromTop / 62) * 0.64, 0.34, 1.0);
          const bottomAO = clamp(0.66 + ((rowBottom - y) / 18) * 0.34, 0.66, 1.0);
          const ao = cavityAO * bottomAO;

          const isBand =
            hasSubtleRibs && (Math.abs(y - band1Y) <= 1 || Math.abs(y - band2Y) <= 1);
          const isPatch = hasLabelPatch && y >= patchTop && y <= patchBot;
          const leanShift = Math.round((rowBottom - y) * leanSlope);

          for (let lx = 0; lx < bookW; lx++) {
            const x = cursorX + lx + leanShift;
            if (x < xStart || x >= xEnd) continue;

            const u = lx / Math.max(1, bookW - 1);
            const idx = y * size + x;
            const curve = Math.sin(u * Math.PI);
            const edgeShade = 0.54 + 0.46 * Math.pow(curve, 0.65);
            const grain = (valueNoise2D(x * 0.5, y * 0.3, 301) - 0.5) * 11;

            let pr = rBase;
            let pg = gBase;
            let pb = bBase;
            let hVal = spineDepth + curve * 0.12;
            let rVal = bookRough;

            if (isPatch && u > 0.15 && u < 0.85) {
              if (patchDark) {
                pr = 28; pg = 24; pb = 22;
              } else {
                pr = 162; pg = 150; pb = 130;
              }
              hVal += 0.02;
            }

            if (isBand && u > 0.08 && u < 0.92) {
              // Muted antique brass / embossed rib (not garish yellow!)
              pr = clamp(pr * 0.55 + 148 * 0.45, 30, 195);
              pg = clamp(pg * 0.55 + 132 * 0.45, 28, 180);
              pb = clamp(pb * 0.55 + 98 * 0.45, 22, 145);
              hVal += 0.05;
              rVal = 0.32;
            }

            if (lx === 0 || lx === bookW - 1) {
              hVal = 0.16;
              pr *= 0.40;
              pg *= 0.40;
              pb *= 0.40;
            }

            // Realistic paper-block top edge dust
            if (y - bookTop < 3) {
              pr = pr * 0.65 + 152 * 0.35;
              pg = pg * 0.65 + 144 * 0.35;
              pb = pb * 0.65 + 128 * 0.35;
              rVal = 0.88;
            }

            const shade = ao * edgeShade;
            data[idx * 4] = clamp(Math.round(pr * shade + grain), 5, 235);
            data[idx * 4 + 1] = clamp(Math.round(pg * shade + grain), 5, 230);
            data[idx * 4 + 2] = clamp(Math.round(pb * shade + grain), 5, 222);
            height[idx] = hVal;
            rough[idx] = rVal;
          }
        }

        cursorX += bookW + (isLastLeaning ? 18 : rng() < 0.10 ? 1 : 0);
      }
    }
  }

  // 3. Desaturated weathered walnut/ash vertical stiles
  for (let bay = 0; bay <= numBays; bay++) {
    const center = Math.floor(bay * bayW);
    for (let dx = -stileHalfW; dx <= stileHalfW; dx++) {
      const x = (center + dx + size) & (size - 1);
      const bevel = 1.0 - Math.pow(Math.abs(dx) / stileHalfW, 3.0) * 0.28;
      for (let y = 0; y < size; y++) {
        const idx = y * size + x;
        const woodGrain =
          valueNoise2D(x * 0.35, y * 0.035, 709) * 0.28 +
          valueNoise2D(x * 0.9, y * 0.09, 733) * 0.12;
        const base = (0.74 + woodGrain) * bevel;
        data[idx * 4] = clamp(Math.round(62 * base), 10, 145);
        data[idx * 4 + 1] = clamp(Math.round(49 * base), 8, 120);
        data[idx * 4 + 2] = clamp(Math.round(37 * base), 6, 98);
        height[idx] = 0.92 * bevel;
        rough[idx] = clamp(0.60 - woodGrain * 0.14, 0.38, 0.82);
      }
    }
  }

  // 4. Horizontal shelf planks (desaturated aged oak/walnut)
  for (let row = 0; row < numShelves; row++) {
    const plankStart = Math.floor((row + 1) * shelfRowsH) - plankThick;
    const plankEnd = Math.floor((row + 1) * shelfRowsH);
    for (let y = plankStart; y < plankEnd; y++) {
      const v = (y - plankStart) / plankThick;
      const profile = 0.88 + Math.sin(v * Math.PI) * 0.12;
      const lipLight = v < 0.22 ? 1.16 : v > 0.82 ? 0.66 : 1.0;

      for (let x = 0; x < size; x++) {
        const idx = y * size + x;
        const woodGrain =
          valueNoise2D(x * 0.03, y * 0.42, 811) * 0.28 +
          valueNoise2D(x * 0.11, y * 0.9, 829) * 0.12;
        const mult = (0.76 + woodGrain) * profile * lipLight;
        data[idx * 4] = clamp(Math.round(68 * mult), 12, 165);
        data[idx * 4 + 1] = clamp(Math.round(54 * mult), 10, 138);
        data[idx * 4 + 2] = clamp(Math.round(41 * mult), 8, 110);
        height[idx] = 0.98 * profile;
        rough[idx] = clamp(0.54 - woodGrain * 0.14, 0.36, 0.76);
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = configureColorTexture(new THREE.CanvasTexture(canvas), maxAnisotropy);
  const { normalMap, roughnessMap } = heightToNormalAndRoughness(
    height,
    rough,
    size,
    2.65,
    maxAnisotropy
  );

  return { map, normalMap, roughnessMap };
}

function createCeilingBookTextures(maxAnisotropy: number): PBRTextureSet {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const rng = mulberry32(445577);

  const numRows = 6;
  const rowH = size / numRows;
  const dividerH = 14;
  const numCols = 3;
  const colW = size / numCols;
  const subStile = 9;

  for (let i = 0; i < size * size; i++) {
    data[i * 4] = 16;
    data[i * 4 + 1] = 14;
    data[i * 4 + 2] = 12;
    data[i * 4 + 3] = 255;
    height[i] = 0.08;
    rough[i] = 0.92;
  }

  for (let r = 0; r < numRows; r++) {
    const y0 = Math.floor(r * rowH) + dividerH;
    const y1 = Math.floor((r + 1) * rowH);
    for (let c = 0; c < numCols; c++) {
      let cx = Math.floor(c * colW) + subStile;
      const cxEnd = Math.floor((c + 1) * colW) - subStile;

      while (cx < cxEnd - 4) {
        const bw = Math.min(cxEnd - cx, Math.floor(9 + rng() * 16));
        if (bw < 5) break;
        const pal = BOOK_PALETTE[Math.floor(rng() * BOOK_PALETTE.length)];
        const tone = 0.74 + rng() * 0.38;
        const cr = clamp(pal[0] * tone, 16, 205);
        const cg = clamp(pal[1] * tone, 15, 198);
        const cb = clamp(pal[2] * tone, 14, 188);
        const inset = Math.floor(rng() * 10);
        const depth = 0.38 + rng() * 0.36;

        for (let y = y0 + inset; y < y1 - inset; y++) {
          const v = (y - y0) / Math.max(1, y1 - y0);
          const vShade = 0.72 + 0.28 * Math.sin(v * Math.PI);
          for (let x = cx; x < cx + bw; x++) {
            const u = (x - cx) / Math.max(1, bw - 1);
            const curve = Math.sin(u * Math.PI);
            const idx = y * size + x;
            const isEdge = x === cx || x === cx + bw - 1;
            const mult = isEdge ? 0.36 : vShade * (0.60 + 0.40 * curve);
            data[idx * 4] = clamp(Math.round(cr * mult), 8, 215);
            data[idx * 4 + 1] = clamp(Math.round(cg * mult), 8, 208);
            data[idx * 4 + 2] = clamp(Math.round(cb * mult), 8, 198);
            height[idx] = isEdge ? 0.15 : depth + curve * 0.12;
            rough[idx] = 0.62 + rng() * 0.22;
          }
        }
        cx += bw;
      }
    }
  }

  for (let r = 0; r < numRows; r++) {
    const ys = Math.floor(r * rowH);
    for (let y = ys; y < ys + dividerH; y++) {
      for (let x = 0; x < size; x++) {
        const idx = y * size + x;
        const g = valueNoise2D(x * 0.04, y * 0.4, 901) * 0.25 + 0.78;
        data[idx * 4] = Math.round(64 * g);
        data[idx * 4 + 1] = Math.round(51 * g);
        data[idx * 4 + 2] = Math.round(39 * g);
        height[idx] = 0.95;
        rough[idx] = 0.58;
      }
    }
  }
  for (let c = 0; c <= numCols; c++) {
    const xs = Math.floor(c * colW);
    for (let dx = -subStile; dx <= subStile; dx++) {
      const x = (xs + dx + size) & (size - 1);
      for (let y = 0; y < size; y++) {
        const idx = y * size + x;
        const g = valueNoise2D(x * 0.4, y * 0.04, 947) * 0.25 + 0.78;
        data[idx * 4] = Math.round(60 * g);
        data[idx * 4 + 1] = Math.round(48 * g);
        data[idx * 4 + 2] = Math.round(37 * g);
        height[idx] = 0.96;
        rough[idx] = 0.58;
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = configureColorTexture(new THREE.CanvasTexture(canvas), maxAnisotropy);
  const { normalMap, roughnessMap } = heightToNormalAndRoughness(
    height,
    rough,
    size,
    2.45,
    maxAnisotropy
  );
  return { map, normalMap, roughnessMap };
}

function createWoodTextures(maxAnisotropy: number): PBRTextureSet {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const numPlanks = 4;
  const plankW = size / numPlanks;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const plankIdx = Math.floor(x / plankW);
      const localX = (x % plankW) / plankW;
      const edgeDist = Math.min(localX, 1.0 - localX);
      const seam = edgeDist < 0.018 ? edgeDist / 0.018 : 1.0;

      const warp = valueNoise2D(x * 0.025, y * 0.008, 1201 + plankIdx * 37) * 14.0;
      const ring = Math.sin((x * 0.16 + warp) * 1.15) * 0.5 + 0.5;
      const fineFiber = valueNoise2D(x * 0.45, y * 0.045, 1307 + plankIdx * 19);
      const dustPatch = valueNoise2D(x * 0.012, y * 0.012, 1451);

      const plankTone = 0.88 + (plankIdx % 2) * 0.09;
      const val = (0.64 + ring * 0.20 + fineFiber * 0.18) * plankTone * (0.45 + 0.55 * seam);
      const dustAmt = clamp((1.0 - edgeDist * 3.2) * 0.24 + (dustPatch - 0.55) * 0.30, 0, 0.30);

      // Realistic desaturated weathered walnut-oak
      const r = (68 * val) * (1 - dustAmt) + 114 * dustAmt;
      const g = (54 * val) * (1 - dustAmt) + 104 * dustAmt;
      const b = (41 * val) * (1 - dustAmt) + 88 * dustAmt;

      data[idx * 4] = clamp(Math.round(r), 8, 190);
      data[idx * 4 + 1] = clamp(Math.round(g), 7, 175);
      data[idx * 4 + 2] = clamp(Math.round(b), 6, 150);
      data[idx * 4 + 3] = 255;

      height[idx] = seam * (0.65 + ring * 0.18 + fineFiber * 0.17);
      rough[idx] = clamp(0.42 + dustAmt * 0.80 + (1 - ring) * 0.14, 0.32, 0.86);
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = configureColorTexture(new THREE.CanvasTexture(canvas), maxAnisotropy);
  const { normalMap, roughnessMap } = heightToNormalAndRoughness(
    height,
    rough,
    size,
    1.85,
    maxAnisotropy
  );
  return { map, normalMap, roughnessMap };
}

function createMarbleTextures(maxAnisotropy: number): PBRTextureSet {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const tiles = 2;
  const tileSize = size / tiles;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const tx = Math.floor(x / tileSize);
      const ty = Math.floor(y / tileSize);
      const tileSeed = (tx * 73 + ty * 139) & 1023;

      const lx = (x % tileSize) / tileSize;
      const ly = (y % tileSize) / tileSize;
      const border = Math.min(Math.min(lx, 1 - lx), Math.min(ly, 1 - ly));
      const grout = border < 0.009 ? border / 0.009 : 1.0;

      const n1 = valueNoise2D(x * 0.009 + tileSeed, y * 0.009, 2101);
      const n2 = valueNoise2D(x * 0.024 + tileSeed, y * 0.024, 2203);
      const n3 = valueNoise2D(x * 0.068, y * 0.068, 2309);
      const veinArg = (x * 0.011 + y * 0.008) + n1 * 4.2 + n2 * 1.6;
      const vein = Math.pow(Math.abs(Math.sin(veinArg * Math.PI)), 0.35);
      const micro = valueNoise2D(x * 0.22, y * 0.22, 2411);

      const m = (0.56 + vein * 0.26 + n3 * 0.14) * (0.48 + 0.52 * grout);
      const r = 82 * m + micro * 9;
      const g = 73 * m + micro * 8;
      const b = 62 * m + micro * 7;

      data[idx * 4] = clamp(Math.round(r), 12, 165);
      data[idx * 4 + 1] = clamp(Math.round(g), 11, 150);
      data[idx * 4 + 2] = clamp(Math.round(b), 10, 132);
      data[idx * 4 + 3] = 255;

      height[idx] = grout * (0.82 + vein * 0.1 + micro * 0.08);
      rough[idx] = grout < 0.9 ? 0.85 : clamp(0.18 + (1 - vein) * 0.18 + n2 * 0.12, 0.14, 0.48);
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = configureColorTexture(new THREE.CanvasTexture(canvas), maxAnisotropy);
  const { normalMap, roughnessMap } = heightToNormalAndRoughness(
    height,
    rough,
    size,
    1.2,
    maxAnisotropy
  );
  return { map, normalMap, roughnessMap };
}

function createGlowSpriteTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;

  // Neutral-white core so sprite color tint works cleanly for both warm lamps AND cold cyan fluorescent tubes!
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.14, 'rgba(245, 245, 245, 0.78)');
  grad.addColorStop(0.36, 'rgba(210, 210, 210, 0.30)');
  grad.addColorStop(0.70, 'rgba(160, 160, 160, 0.07)');
  grad.addColorStop(1.0, 'rgba(120, 120, 120, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createFlashlightCookie(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, size, size);

  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half * 0.96);
  grad.addColorStop(0.0, 'rgba(255, 248, 234, 1.0)');
  grad.addColorStop(0.24, 'rgba(250, 238, 214, 0.92)');
  grad.addColorStop(0.46, 'rgba(215, 196, 164, 0.42)');
  grad.addColorStop(0.58, 'rgba(235, 214, 180, 0.50)');
  grad.addColorStop(0.76, 'rgba(155, 134, 104, 0.15)');
  grad.addColorStop(0.95, 'rgba(35, 28, 20, 0.02)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createDustMoteTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const h = size / 2;
  const grad = ctx.createRadialGradient(h, h, 0, h, h, h);
  grad.addColorStop(0.0, 'rgba(245, 240, 228, 0.92)');
  grad.addColorStop(0.45, 'rgba(210, 204, 190, 0.42)');
  grad.addColorStop(1.0, 'rgba(170, 165, 150, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Dedicated 2-Zone Book Binding & Page-Block PBR Texture (512x512):
 *  - Upper half (UV.y 0.5..1.0): Fine linen/buckram book cover weave, spine hinge crease & blind-tooled border
 *  - Lower half (UV.y 0.0..0.5): Compressed creamy-grey layered paper page edges (ZERO wood grain!)
 */
function createBookPropTextures(maxAnisotropy: number): PBRTextureSet {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    // Canvas y=0 corresponds to UV.y=1.0 (upper half = cover), y>=256 -> UV.y<0.5 (lower half = pages)
    const isCover = y < size / 2;
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      if (isCover) {
        const u = x / size;
        const v = y / (size / 2);
        // Fine cross-hatched buckram cloth weave + leather micro-pebble
        const weaveX = Math.sin(x * 1.45) * 0.5 + 0.5;
        const weaveY = Math.sin(y * 1.45) * 0.5 + 0.5;
        const cloth = (weaveX * 0.5 + weaveY * 0.5) * 0.14;
        const pebble = valueNoise2D(x * 0.25, y * 0.25, 3109) * 0.16;

        // Spine hinge groove along u ~ 0.11 & blind-stamped border frame
        const hinge = Math.exp(-Math.pow((u - 0.11) / 0.016, 2)) * 0.35;
        const borderDist = Math.min(Math.min(u - 0.15, 0.94 - u), Math.min(v - 0.08, 0.92 - v));
        const frameGroove =
          u > 0.14 && Math.abs(borderDist) < 0.014 ? 0.25 : 0.0;

        // Neutral bright greyscale base so per-instance color tints cleanly into archival cloth tones!
        const lum = clamp(0.76 + cloth + pebble - hinge - frameGroove, 0.25, 0.98);
        const c = Math.round(lum * 235);
        data[idx * 4] = c;
        data[idx * 4 + 1] = Math.round(c * 0.99);
        data[idx * 4 + 2] = Math.round(c * 0.96);
        data[idx * 4 + 3] = 255;

        height[idx] = 0.65 + cloth * 0.8 + pebble * 0.6 - hinge * 0.9 - frameGroove * 0.7;
        rough[idx] = clamp(0.68 + cloth * 0.5 - hinge * 0.15, 0.48, 0.92);
      } else {
        // Layered paper page-block edges!
        const sheetWave = Math.sin(y * 2.35 + valueNoise2D(x * 0.04, y * 0.1, 3301) * 2.2) * 0.5 + 0.5;
        const ageStain = valueNoise2D(x * 0.025, y * 0.035, 3347) * 0.15;
        const basePaper = 0.76 + sheetWave * 0.14 - ageStain;

        data[idx * 4] = clamp(Math.round(basePaper * 224), 90, 232);
        data[idx * 4 + 1] = clamp(Math.round(basePaper * 214), 85, 222);
        data[idx * 4 + 2] = clamp(Math.round(basePaper * 190), 72, 198);
        data[idx * 4 + 3] = 255;

        height[idx] = 0.45 + sheetWave * 0.45;
        rough[idx] = 0.88;
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = configureColorTexture(new THREE.CanvasTexture(canvas), maxAnisotropy);
  const { normalMap, roughnessMap } = heightToNormalAndRoughness(
    height,
    rough,
    size,
    1.55,
    maxAnisotropy
  );
  return { map, normalMap, roughnessMap };
}

/**
 * Archival Card-Catalog Cabinet PBR Texture (1024x1024) for Zone 9 ("Картотечный Колодец"):
 * Grid of dark oak index drawers with tarnished brass label holders & pale index cards.
 */
function createCatalogCabinetTextures(maxAnisotropy: number): PBRTextureSet {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  // Dark aged walnut-oak cabinet frame background
  ctx.fillStyle = '#251e18';
  ctx.fillRect(0, 0, size, size);
  height.fill(0.75);
  rough.fill(0.72);

  const cols = 6;
  const rows = 9;
  const cellW = size / cols;
  const cellH = size / rows;
  const rand = mulberry32(99173);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = Math.round(c * cellW + 7);
      const y0 = Math.round(r * cellH + 6);
      const dw = Math.round(cellW - 14);
      const dh = Math.round(cellH - 12);

      // Dark seam gap around drawer
      ctx.fillStyle = '#0e0b09';
      ctx.fillRect(x0 - 3, y0 - 3, dw + 6, dh + 6);

      // Drawer wooden face with slight per-drawer tonal variation
      const v = 0.84 + rand() * 0.30;
      const wr = Math.round(52 * v);
      const wg = Math.round(42 * v);
      const wb = Math.round(33 * v);
      ctx.fillStyle = `rgb(${wr},${wg},${wb})`;
      ctx.fillRect(x0, y0, dw, dh);

      // Subtle top highlight bevel
      ctx.fillStyle = `rgba(140, 122, 100, 0.16)`;
      ctx.fillRect(x0 + 1, y0 + 1, dw - 2, 3);

      // Tarnished brass label frame in upper-middle of drawer
      const fw = Math.round(dw * 0.48);
      const fh = Math.round(dh * 0.36);
      const fx = Math.round(x0 + (dw - fw) * 0.5);
      const fy = Math.round(y0 + dh * 0.20);

      ctx.fillStyle = '#5c4e38';
      ctx.fillRect(fx, fy, fw, fh);

      // Pale aged paper index card inside frame (some drawers missing card!)
      if (rand() > 0.14) {
        const cardTone = Math.round(168 + rand() * 36);
        ctx.fillStyle = `rgb(${cardTone}, ${cardTone - 8}, ${cardTone - 22})`;
        ctx.fillRect(fx + 4, fy + 4, fw - 8, fh - 8);
        // Tiny handwritten line scribble
        ctx.fillStyle = 'rgba(45, 40, 35, 0.55)';
        ctx.fillRect(fx + 9, fy + Math.round(fh * 0.46), Math.round((fw - 18) * (0.4 + rand() * 0.5)), 2);
      } else {
        ctx.fillStyle = '#1d1813';
        ctx.fillRect(fx + 4, fy + 4, fw - 8, fh - 8);
      }

      // Small round tarnished pull-knob below label frame
      const kx = Math.round(x0 + dw * 0.5);
      const ky = Math.round(y0 + dh * 0.74);
      ctx.fillStyle = '#4e4230';
      ctx.beginPath();
      ctx.arc(kx, ky, 5.5, 0, Math.PI * 2);
      ctx.fill();

      // Stamp height & roughness buffers for crisp 3D normal relief
      for (let py = Math.max(0, y0 - 3); py < Math.min(size, y0 + dh + 3); py++) {
        for (let px = Math.max(0, x0 - 3); px < Math.min(size, x0 + dw + 3); px++) {
          const idx = py * size + px;
          const inDrawer = px >= x0 && px < x0 + dw && py >= y0 && py < y0 + dh;
          if (!inDrawer) {
            height[idx] = 0.12;
            rough[idx] = 0.95;
          } else {
            const inFrame = px >= fx && px < fx + fw && py >= fy && py < fy + fh;
            const dKnob = Math.hypot(px - kx, py - ky);
            if (dKnob < 6) {
              height[idx] = 0.98;
              rough[idx] = 0.42;
            } else if (inFrame) {
              height[idx] = 0.84;
              rough[idx] = 0.52;
            } else {
              height[idx] = 0.64 + valueNoise2D(px * 0.2, py * 0.05, 811) * 0.08;
              rough[idx] = 0.68;
            }
          }
        }
      }
    }
  }

  const map = configureColorTexture(new THREE.CanvasTexture(canvas), maxAnisotropy);
  const { normalMap, roughnessMap } = heightToNormalAndRoughness(
    height,
    rough,
    size,
    2.4,
    maxAnisotropy
  );
  return { map, normalMap, roughnessMap };
}

/**
 * Hanging Cast-Iron Archive Sector Plaques (matching Reference Photo 7: "СЕКТОР А-17 / УРОВНИ ∞")
 */
function createSectorPlaqueTextures(): THREE.CanvasTexture[] {
  const labels: Array<[string, string]> = [
    ['СЕКТОР А-17', 'УРОВНИ  ∞'],
    ['К ЦЕНТРУ  →', 'ЯРУС  —  IX'],
    ['АРХИВ Б-04', 'СВОД БЕЗ ДНА'],
    ['КАТАЛОГ XII', 'ПРОХОД ЗАКРЫТ'],
  ];

  return labels.map(([line1, line2], idx) => {
    const w = 512;
    const h = 256;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    // Dark oxidized cast-iron base
    ctx.fillStyle = '#171716';
    ctx.fillRect(0, 0, w, h);

    // Subtle weathered iron grain & grime
    for (let i = 0; i < 900; i++) {
      const gx = (Math.sin(i * 73.1 + idx) * 0.5 + 0.5) * w;
      const gy = (Math.cos(i * 41.7 + idx) * 0.5 + 0.5) * h;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(62,58,50,0.08)' : 'rgba(8,8,7,0.14)';
      ctx.fillRect(gx, gy, 14, 8);
    }

    // Double aged-brass / pale-chalk border matching photo 7
    ctx.strokeStyle = 'rgba(176, 166, 144, 0.62)';
    ctx.lineWidth = 3.5;
    ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.strokeStyle = 'rgba(140, 130, 112, 0.34)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(22, 22, w - 44, h - 44);

    // Typography
    ctx.fillStyle = 'rgba(205, 196, 176, 0.82)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 40px Georgia, "Times New Roman", serif';
    ctx.fillText(line1, w * 0.5, h * 0.40);

    ctx.fillStyle = 'rgba(182, 173, 154, 0.68)';
    ctx.font = 'normal 29px Georgia, "Times New Roman", serif';
    ctx.fillText(line2, w * 0.5, h * 0.68);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  });
}

/** Fibre/crease albedo and layered cut edges, with actual PBR micro-relief. */
export function createPaperTextures(maxAnisotropy: number, edges = false): PBRTextureSet {
  const size = 512, random = mulberry32(edges ? 51813 : 51803);
  const rgba = new Uint8Array(size*size*4), height = new Float32Array(size*size), rough = new Float32Array(size*size);
  for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
    const i=y*size+x, fibre=random();
    const crease=Math.pow(Math.max(0,Math.cos((x+y*.13)*.048)),28)*.13;
    const layer=edges ? ((y%5===0 ? -.17 : .025)+Math.sin(x*.035+y*.7)*.018) : 0;
    const foxing=Math.max(0,valueNoise2D(x*.045,y*.045,919)-.64)*.45;
    const v=clamp(.77+(fibre-.5)*.10-crease+layer-foxing,.34,.94);
    rgba[i*4]=Math.round(v*255); rgba[i*4+1]=Math.round(v*.974*255); rgba[i*4+2]=Math.round(v*.898*255); rgba[i*4+3]=255;
    height[i]=.5+(fibre-.5)*.09-crease*.8+layer*.6;
    rough[i]=.9+fibre*.09;
  }
  const map=new THREE.DataTexture(rgba,size,size,THREE.RGBAFormat);
  map.colorSpace=THREE.SRGBColorSpace; map.wrapS=map.wrapT=THREE.RepeatWrapping;
  map.magFilter=THREE.LinearFilter;map.minFilter=THREE.LinearMipmapLinearFilter;map.generateMipmaps=true;map.anisotropy=maxAnisotropy;map.needsUpdate=true;
  return {map,...heightToNormalAndRoughness(height,rough,size,2.2,maxAnisotropy)};
}

export function createProceduralTextureLibrary(renderer: THREE.WebGLRenderer): ProceduralTextureLibrary {
  const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy() || 8);
  const paper = createPaperTextures(maxAniso);
  const paperEdges = createPaperTextures(maxAniso, true);
  const bookcase = createBookcaseTextures(maxAniso);
  const ceilingBooks = createCeilingBookTextures(maxAniso);
  const wood = createWoodTextures(maxAniso);
  const marble = createMarbleTextures(maxAniso);
  const bookProp = createBookPropTextures(maxAniso);
  const catalogCabinet = createCatalogCabinetTextures(maxAniso);
  const sectorPlaques = createSectorPlaqueTextures();
  const glowSprite = createGlowSpriteTexture();
  const flashlightCookie = createFlashlightCookie();
  const dustMote = createDustMoteTexture();

  return {
    paper, paperEdges,
    bookcase,
    ceilingBooks,
    wood,
    marble,
    bookProp,
    catalogCabinet,
    sectorPlaques,
    glowSprite,
    flashlightCookie,
    dustMote,
    dispose() {
      for (const p of [paper,paperEdges]) {p.map.dispose();p.normalMap.dispose();p.roughnessMap.dispose();}
      bookcase.map.dispose();
      bookcase.normalMap.dispose();
      bookcase.roughnessMap.dispose();
      ceilingBooks.map.dispose();
      ceilingBooks.normalMap.dispose();
      ceilingBooks.roughnessMap.dispose();
      wood.map.dispose();
      wood.normalMap.dispose();
      wood.roughnessMap.dispose();
      marble.map.dispose();
      marble.normalMap.dispose();
      marble.roughnessMap.dispose();
      bookProp.map.dispose();
      bookProp.normalMap.dispose();
      bookProp.roughnessMap.dispose();
      catalogCabinet.map.dispose();
      catalogCabinet.normalMap.dispose();
      catalogCabinet.roughnessMap.dispose();
      sectorPlaques.forEach((t) => t.dispose());
      glowSprite.dispose();
      flashlightCookie.dispose();
      dustMote.dispose();
    },
  };
}
