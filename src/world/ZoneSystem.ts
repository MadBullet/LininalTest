import * as THREE from 'three';
import { fbm2D, clamp, lerp, smoothRange } from '../math/SeededRandom';
import { ENTRANCE_FRONT_Z } from './WorldGenerator';

export type ZoneId =
  | 'entrance_amber'
  | 'enclosed_portals'
  | 'lattice_canopy'
  | 'vertigo_canyon'
  | 'fluorescent_void';

export interface ZoneVisualProfile {
  id: ZoneId;
  title: string;
  subtitle: string;
  skyColor: THREE.Color;
  fogNearColor: THREE.Color;
  fogHorizonColor: THREE.Color;
  abyssColor: THREE.Color;
  shaftColor: THREE.Color;
  hemiSkyColor: THREE.Color;
  hemiGroundColor: THREE.Color;
  hemiIntensity: number;
  dirColor: THREE.Color;
  dirIntensity: number;
  fogDensity: number;
  exposure: number;
  // Audio mood parameters (0..1)
  droneDarkness: number;
  droneDissonance: number;
  fluorescentHum: number;
  highLatticeAir: number;
}

export const ZONE_PROFILES: Record<ZoneId, ZoneVisualProfile> = {
  // Photo 1: Warm muted archival stone & descending rows
  entrance_amber: {
    id: 'entrance_amber',
    title: 'Входная Терраса',
    subtitle: 'Полированный камень у кромки нисходящих стеллажей',
    skyColor: new THREE.Color(0x6c5740),
    fogNearColor: new THREE.Color(0x4a3a2a),
    fogHorizonColor: new THREE.Color(0x7d6549),
    abyssColor: new THREE.Color(0x090705),
    shaftColor: new THREE.Color(0xb89262),
    hemiSkyColor: new THREE.Color(0xc4a47c),
    hemiGroundColor: new THREE.Color(0x241a12),
    hemiIntensity: 1.05,
    dirColor: new THREE.Color(0xe6c396),
    dirIntensity: 1.15,
    fogDensity: 0.0072,
    exposure: 1.04,
    droneDarkness: 0.35,
    droneDissonance: 0.20,
    fluorescentHum: 0.0,
    highLatticeAir: 0.1,
  },

  // Photo 4: Grounded dark walnut gloom, towering walls blocking horizon, nested rectangular portals
  enclosed_portals: {
    id: 'enclosed_portals',
    title: 'Замкнутые Колодцы',
    subtitle: 'Сплошные стены до свода и анфилады сквозных проёмов',
    skyColor: new THREE.Color(0x52514a),
    fogNearColor: new THREE.Color(0x2c2b27),
    fogHorizonColor: new THREE.Color(0x636259),
    abyssColor: new THREE.Color(0x060605),
    shaftColor: new THREE.Color(0x8c8878),
    hemiSkyColor: new THREE.Color(0x9a978c),
    hemiGroundColor: new THREE.Color(0x181613),
    hemiIntensity: 0.92,
    dirColor: new THREE.Color(0xc2bdb0),
    dirIntensity: 0.95,
    fogDensity: 0.0095,
    exposure: 0.98,
    droneDarkness: 0.72,
    droneDissonance: 0.58,
    fluorescentHum: 0.05,
    highLatticeAir: 0.08,
  },

  // Photo 2: Multi-tier timber & book lattice ceiling against pale overcast white glow, long straight aisles
  lattice_canopy: {
    id: 'lattice_canopy',
    title: 'Решётчатый Свод',
    subtitle: 'Многоярусные балки с книгами под белёсой пустотой',
    skyColor: new THREE.Color(0xcfd4d0),
    fogNearColor: new THREE.Color(0x6d726e),
    fogHorizonColor: new THREE.Color(0xc8ceca),
    abyssColor: new THREE.Color(0x0b0d0c),
    shaftColor: new THREE.Color(0xdde3df),
    hemiSkyColor: new THREE.Color(0xe2e7e4),
    hemiGroundColor: new THREE.Color(0x26221d),
    hemiIntensity: 1.28,
    dirColor: new THREE.Color(0xf0f4f2),
    dirIntensity: 1.25,
    fogDensity: 0.0068,
    exposure: 1.06,
    droneDarkness: 0.45,
    droneDissonance: 0.42,
    fluorescentHum: 0.0,
    highLatticeAir: 0.88,
  },

  // Photo 3: Towering pale/cool canyon walls, staggered overhangs, cool slate light above ink-black chasm
  vertigo_canyon: {
    id: 'vertigo_canyon',
    title: 'Ущелье Сдвига',
    subtitle: 'Отвесные стены в десятки ярусов и узкие ленты над тьмой',
    skyColor: new THREE.Color(0x9fb0ba),
    fogNearColor: new THREE.Color(0x3b464d),
    fogHorizonColor: new THREE.Color(0x8fa1ac),
    abyssColor: new THREE.Color(0x030405),
    shaftColor: new THREE.Color(0xb4c6d1),
    hemiSkyColor: new THREE.Color(0xc4d4de),
    hemiGroundColor: new THREE.Color(0x13171a),
    hemiIntensity: 1.12,
    dirColor: new THREE.Color(0xd8e6f0),
    dirIntensity: 1.10,
    fogDensity: 0.0078,
    exposure: 1.02,
    droneDarkness: 0.82,
    droneDissonance: 0.76,
    fluorescentHum: 0.0,
    highLatticeAir: 0.55,
  },

  // Photo 5: Pitch-black upper void, hanging inverted ceiling shelves with cold flickering fluorescent tubes
  fluorescent_void: {
    id: 'fluorescent_void',
    title: 'Люминесцентная Изнанка',
    subtitle: 'Нависающие сверху секции и холодный гул мигающих ламп',
    skyColor: new THREE.Color(0x07090d),
    fogNearColor: new THREE.Color(0x0b0f14),
    fogHorizonColor: new THREE.Color(0x121820),
    abyssColor: new THREE.Color(0x020304),
    shaftColor: new THREE.Color(0x88b8d6),
    hemiSkyColor: new THREE.Color(0x6e8fa6),
    hemiGroundColor: new THREE.Color(0x0b0d10),
    hemiIntensity: 0.76,
    dirColor: new THREE.Color(0xbbe2ff),
    dirIntensity: 0.62,
    fogDensity: 0.0088,
    exposure: 0.96,
    droneDarkness: 0.94,
    droneDissonance: 0.88,
    fluorescentHum: 0.92,
    highLatticeAir: 0.05,
  },
};

export interface ZoneSample {
  primary: ZoneId;
  secondary: ZoneId;
  /** 0.0 = pure primary center, 0.5 = exact seam boundary between primary & secondary! */
  blend: number;
  /** 0.0 inside a zone core, peaks at 1.0 right on the stitching seam ("склейка локаций")! */
  seamIntensity: number;
}

const DEEP_ZONES: ZoneId[] = [
  'enclosed_portals',
  'lattice_canopy',
  'vertigo_canyon',
  'fluorescent_void',
];

/**
 * Evaluates which architectural zone (and smooth seam blend!) governs world point (wx, wz).
 * Uses domain-warped macro-territories (~135m across) so boundaries are unmistakable yet smoothly stitched!
 */
export function sampleZoneAt(wx: number, wz: number, seed: number): ZoneSample {
  const distEntrance = Math.hypot(wx, wz - ENTRANCE_FRONT_Z);

  // Smooth transition out of Zone I (Entrance Hall) between 38m and 62m
  if (distEntrance < 38.0) {
    return {
      primary: 'entrance_amber',
      secondary: 'enclosed_portals',
      blend: 0,
      seamIntensity: 0,
    };
  }

  // Domain-warped Voronoi territories (~130m cell spacing) for organic, clear regional borders!
  const scale = 1.0 / 128.0;
  const warpX = (fbm2D(wx * 0.012, wz * 0.012, seed + 401, 2) - 0.5) * 0.55;
  const warpZ = (fbm2D(wx * 0.012 + 31.7, wz * 0.012 - 19.3, seed + 409, 2) - 0.5) * 0.55;

  const px = wx * scale + warpX;
  const pz = (wz - ENTRANCE_FRONT_Z) * scale + warpZ;

  const ix = Math.floor(px);
  const iz = Math.floor(pz);

  let bestD1 = 999;
  let bestD2 = 999;
  let bestZone1: ZoneId = 'enclosed_portals';
  let bestZone2: ZoneId = 'lattice_canopy';

  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cz = iz + dz;

      // Deterministic jittered Voronoi site
      const h1 = Math.sin(cx * 127.1 + cz * 311.7 + (seed % 997)) * 43758.5453;
      const h2 = Math.sin(cx * 269.5 + cz * 183.3 + (seed % 991)) * 43758.5453;
      const jx = cx + 0.18 + (h1 - Math.floor(h1)) * 0.64;
      const jz = cz + 0.18 + (h2 - Math.floor(h2)) * 0.64;

      const d = Math.hypot(px - jx, pz - jz);

      // Cell (0, -1) right in front of entrance is guaranteed 'enclosed_portals' (Photo 4),
      // while neighboring territories fan out into Photo 2, Photo 3, and Photo 5!
      let cellZone: ZoneId;
      if (cx === 0 && (cz === 0 || cz === -1)) {
        cellZone = 'enclosed_portals';
      } else if (cx === -1 && cz === -1) {
        cellZone = 'lattice_canopy';
      } else if (cx === 1 && cz === -1) {
        cellZone = 'vertigo_canyon';
      } else if (cx === 0 && cz === -2) {
        cellZone = 'fluorescent_void';
      } else {
        const idx = Math.abs((cx * 73 + cz * 137 + seed) | 0) % DEEP_ZONES.length;
        cellZone = DEEP_ZONES[idx];
      }

      if (d < bestD1) {
        bestD2 = bestD1;
        bestZone2 = bestZone1;
        bestD1 = d;
        bestZone1 = cellZone;
      } else if (d < bestD2) {
        bestD2 = d;
        bestZone2 = cellZone;
      }
    }
  }

  // Entrance outer seam (38m..62m) smoothly hands off from entrance_amber into the first territory
  if (distEntrance < 62.0) {
    const t = smoothRange(38.0, 62.0, distEntrance);
    const seam = Math.sin(t * Math.PI);
    return {
      primary: t < 0.5 ? 'entrance_amber' : bestZone1,
      secondary: t < 0.5 ? bestZone1 : 'entrance_amber',
      blend: t < 0.5 ? t : 1.0 - t,
      seamIntensity: seam,
    };
  }

  if (bestZone1 === bestZone2) {
    return {
      primary: bestZone1,
      secondary: bestZone2,
      blend: 0,
      seamIntensity: 0,
    };
  }

  // Distance to Voronoi border: (bestD2 - bestD1) == 0 right on the border!
  // Border width ~0.18 in scaled space (~23 meters in world space -> distinct yet smooth stitching!)
  const edgeDelta = clamp((bestD2 - bestD1) / 0.19, 0, 1);
  const blend = 0.5 * (1.0 - smoothRange(0, 1, edgeDelta));
  const seamIntensity = Math.pow(1.0 - edgeDelta, 1.5);

  return {
    primary: bestZone1,
    secondary: bestZone2,
    blend,
    seamIntensity,
  };
}

export class BlendedZoneState {
  public skyColor = new THREE.Color();
  public fogNearColor = new THREE.Color();
  public fogHorizonColor = new THREE.Color();
  public abyssColor = new THREE.Color();
  public shaftColor = new THREE.Color();
  public hemiSkyColor = new THREE.Color();
  public hemiGroundColor = new THREE.Color();
  public dirColor = new THREE.Color();

  public hemiIntensity = 1.0;
  public dirIntensity = 1.0;
  public fogDensity = 0.0075;
  public exposure = 1.0;

  public droneDarkness = 0.4;
  public droneDissonance = 0.25;
  public fluorescentHum = 0.0;
  public highLatticeAir = 0.1;

  public evaluate(sample: ZoneSample): void {
    const a = ZONE_PROFILES[sample.primary];
    const b = ZONE_PROFILES[sample.secondary];
    const t = sample.blend;

    this.skyColor.copy(a.skyColor).lerp(b.skyColor, t);
    this.fogNearColor.copy(a.fogNearColor).lerp(b.fogNearColor, t);
    this.fogHorizonColor.copy(a.fogHorizonColor).lerp(b.fogHorizonColor, t);
    this.abyssColor.copy(a.abyssColor).lerp(b.abyssColor, t);
    this.shaftColor.copy(a.shaftColor).lerp(b.shaftColor, t);
    this.hemiSkyColor.copy(a.hemiSkyColor).lerp(b.hemiSkyColor, t);
    this.hemiGroundColor.copy(a.hemiGroundColor).lerp(b.hemiGroundColor, t);
    this.dirColor.copy(a.dirColor).lerp(b.dirColor, t);

    this.hemiIntensity = lerp(a.hemiIntensity, b.hemiIntensity, t);
    this.dirIntensity = lerp(a.dirIntensity, b.dirIntensity, t);
    this.fogDensity = lerp(a.fogDensity, b.fogDensity, t);
    this.exposure = lerp(a.exposure, b.exposure, t);

    this.droneDarkness = lerp(a.droneDarkness, b.droneDarkness, t);
    this.droneDissonance = lerp(a.droneDissonance, b.droneDissonance, t);
    this.fluorescentHum = lerp(a.fluorescentHum, b.fluorescentHum, t);
    this.highLatticeAir = lerp(a.highLatticeAir, b.highLatticeAir, t);
  }
}
