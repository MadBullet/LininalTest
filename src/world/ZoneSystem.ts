import { spaceCoordinates, spaceTheme, SPACE_SIZE } from './SpatialTheme';
import * as THREE from 'three';
import { fbm2D, hash2i, clamp, lerp, smoothRange } from '../math/SeededRandom';

export type ZoneId =
  | 'entrance_amber'       // Zone 1: Polished dark stone terrace & stepped threshold
  | 'enclosed_portals'     // Zone 2: Dark walnut wells & nested rectangular bookcase portals
  | 'lattice_canopy'       // Zone 3: Multi-tiered timber/book ceiling trusses & overcast sky
  | 'vertigo_canyon'       // Zone 4: Skyscraper canyon walls & pale slate mist above black void
  | 'fluorescent_void'     // Zone 5: Pitch-black upper void, hanging 3D bookcases & buzzing cold tubes
  | 'pale_birch_vault'     // Zone 6: Bleached birch corridors & flush book-spine floors
  | 'cathedral_atrium'     // Zone 7: Soaring dark atrium, stepped pillars, iron railings & plaques
  | 'tilted_subsidence'    // Zone 8: Subsided tilted walls, wallrun chasms & low sagging slide-beams
  | 'catalog_well'         // Zone 9: Deep card-catalog well with protruding climbable index drawers
  | 'monolith_collapse'    // Zone 10 (v0.04): Cyclopean toppled 35m bookcase monoliths leaning at 15-30°
  | 'paper_bindery'        // Zone 11 (v0.04): Layered uncut paper stacks, iron presses & swaying overhead sheets
  | 'reading_amphitheater';// Zone 12 (v0.04): Concentric stepped dark-oak reading desks around central pit

export type SubSpaceType =
  | 'corridor'         // Classic dense stacks & interweaving aisles
  | 'shaft_well'       // Sudden vertical light-shaft / open multi-story well with perimeter galleries
  | 'fallen_ramp'      // Diagonal toppled shelf-ramps & staggered split-level terraces
  | 'overlook_balcony';// Wide cantilevered overlook platform facing a deep chasm

export interface ZoneVisualProfile {
  id: ZoneId;
  title: string;
  subtitle: string;
  skyColor: THREE.Color;
  fogNearColor: THREE.Color;
  fogHorizonColor: THREE.Color;
  abyssColor: THREE.Color;
  shaftColor: THREE.Color;
  woodTint: THREE.Color;
  hemiSkyColor: THREE.Color;
  hemiGroundColor: THREE.Color;
  hemiIntensity: number;
  dirColor: THREE.Color;
  dirIntensity: number;
  fogDensity: number;
  exposure: number;
  droneDarkness: number;
  droneDissonance: number;
  fluorescentHum: number;
  highLatticeAir: number;
}

export const ZONE_PROFILES: Record<ZoneId, ZoneVisualProfile> = {
  entrance_amber: {
    id: 'entrance_amber',
    title: 'Входная Терраса',
    subtitle: 'Полированный камень у кромки нисходящих рядов',
    skyColor: new THREE.Color(0x524538),
    fogNearColor: new THREE.Color(0x3b3127),
    fogHorizonColor: new THREE.Color(0x6e5d4b),
    abyssColor: new THREE.Color(0x090706),
    shaftColor: new THREE.Color(0xb8a082),
    woodTint: new THREE.Color(1.0, 0.98, 0.95),
    hemiSkyColor: new THREE.Color(0xb8a58e),
    hemiGroundColor: new THREE.Color(0x1f1914),
    hemiIntensity: 1.04,
    dirColor: new THREE.Color(0xd9c5ab),
    dirIntensity: 1.08,
    fogDensity: 0.0072,
    exposure: 1.02,
    droneDarkness: 0.28,
    droneDissonance: 0.16,
    fluorescentHum: 0.0,
    highLatticeAir: 0.10,
  },

  enclosed_portals: {
    id: 'enclosed_portals',
    title: 'Сумрачные Анфилады',
    subtitle: 'Глухие книжные стены и сквозные проёмы без дверей',
    skyColor: new THREE.Color(0x3a3a35),
    fogNearColor: new THREE.Color(0x282824),
    fogHorizonColor: new THREE.Color(0x52514a),
    abyssColor: new THREE.Color(0x060605),
    shaftColor: new THREE.Color(0x8c8a7e),
    woodTint: new THREE.Color(0.90, 0.89, 0.86),
    hemiSkyColor: new THREE.Color(0x8e8d84),
    hemiGroundColor: new THREE.Color(0x141412),
    hemiIntensity: 0.88,
    dirColor: new THREE.Color(0xb0aea2),
    dirIntensity: 0.82,
    fogDensity: 0.0102,
    exposure: 0.95,
    droneDarkness: 0.66,
    droneDissonance: 0.56,
    fluorescentHum: 0.05,
    highLatticeAir: 0.05,
  },

  lattice_canopy: {
    id: 'lattice_canopy',
    title: 'Решётчатый Свод',
    subtitle: 'Многоярусные деревянные фермы под белёсой пеленой',
    skyColor: new THREE.Color(0xc2c7c3),
    fogNearColor: new THREE.Color(0x646864),
    fogHorizonColor: new THREE.Color(0xb8bdb9),
    abyssColor: new THREE.Color(0x0c0d0c),
    shaftColor: new THREE.Color(0xd5dad6),
    woodTint: new THREE.Color(1.08, 1.06, 1.02),
    hemiSkyColor: new THREE.Color(0xd2d6d2),
    hemiGroundColor: new THREE.Color(0x252623),
    hemiIntensity: 1.25,
    dirColor: new THREE.Color(0xe0e3df),
    dirIntensity: 1.15,
    fogDensity: 0.0066,
    exposure: 1.03,
    droneDarkness: 0.34,
    droneDissonance: 0.30,
    fluorescentHum: 0.0,
    highLatticeAir: 0.85,
  },

  vertigo_canyon: {
    id: 'vertigo_canyon',
    title: 'Каньоны Головокружения',
    subtitle: 'Отвесные стены до облаков и чёрные щели без дна',
    skyColor: new THREE.Color(0x8a9aa3),
    fogNearColor: new THREE.Color(0x414a50),
    fogHorizonColor: new THREE.Color(0x8c9ca6),
    abyssColor: new THREE.Color(0x030405),
    shaftColor: new THREE.Color(0xb2c0c9),
    woodTint: new THREE.Color(1.12, 1.10, 1.06),
    hemiSkyColor: new THREE.Color(0xaec0cb),
    hemiGroundColor: new THREE.Color(0x111518),
    hemiIntensity: 1.10,
    dirColor: new THREE.Color(0xc8d4dc),
    dirIntensity: 1.05,
    fogDensity: 0.0060,
    exposure: 1.0,
    droneDarkness: 0.54,
    droneDissonance: 0.64,
    fluorescentHum: 0.0,
    highLatticeAir: 0.72,
  },

  fluorescent_void: {
    id: 'fluorescent_void',
    title: 'Люминесцентный Лабиринт',
    subtitle: 'Нависающие секции и холодный гул ламп в пустоте',
    skyColor: new THREE.Color(0x06080b),
    fogNearColor: new THREE.Color(0x101419),
    fogHorizonColor: new THREE.Color(0x090c10),
    abyssColor: new THREE.Color(0x020304),
    shaftColor: new THREE.Color(0x8ba3b5),
    woodTint: new THREE.Color(0.88, 0.90, 0.93),
    hemiSkyColor: new THREE.Color(0x6e8394),
    hemiGroundColor: new THREE.Color(0x090b0e),
    hemiIntensity: 0.66,
    dirColor: new THREE.Color(0xa4bed1),
    dirIntensity: 0.54,
    fogDensity: 0.0114,
    exposure: 0.93,
    droneDarkness: 0.92,
    droneDissonance: 0.86,
    fluorescentHum: 0.95,
    highLatticeAir: 0.08,
  },

  pale_birch_vault: {
    id: 'pale_birch_vault',
    title: 'Бледный Архив',
    subtitle: 'Светлое дерево и площади, вымощенные корешками книг',
    skyColor: new THREE.Color(0x829299),
    fogNearColor: new THREE.Color(0x58656b),
    fogHorizonColor: new THREE.Color(0x85959c),
    abyssColor: new THREE.Color(0x0a0d0f),
    shaftColor: new THREE.Color(0xc2cfd4),
    woodTint: new THREE.Color(1.72, 1.67, 1.56),
    hemiSkyColor: new THREE.Color(0xc4d0d6),
    hemiGroundColor: new THREE.Color(0x282d30),
    hemiIntensity: 1.18,
    dirColor: new THREE.Color(0xd8e0e3),
    dirIntensity: 0.98,
    fogDensity: 0.0082,
    exposure: 1.02,
    droneDarkness: 0.42,
    droneDissonance: 0.48,
    fluorescentHum: 0.12,
    highLatticeAir: 0.38,
  },

  cathedral_atrium: {
    id: 'cathedral_atrium',
    title: 'Вертикальный Атриум',
    subtitle: 'Чугунные таблички, ступенчатые столбы и узкие прорези света',
    skyColor: new THREE.Color(0x464a4f),
    fogNearColor: new THREE.Color(0x26282b),
    fogHorizonColor: new THREE.Color(0x4d5258),
    abyssColor: new THREE.Color(0x040506),
    shaftColor: new THREE.Color(0xa8b0b8),
    woodTint: new THREE.Color(0.76, 0.72, 0.68),
    hemiSkyColor: new THREE.Color(0x8e969e),
    hemiGroundColor: new THREE.Color(0x121214),
    hemiIntensity: 0.92,
    dirColor: new THREE.Color(0xc4cbd1),
    dirIntensity: 0.94,
    fogDensity: 0.0074,
    exposure: 0.97,
    droneDarkness: 0.72,
    droneDissonance: 0.68,
    fluorescentHum: 0.0,
    highLatticeAir: 0.62,
  },

  tilted_subsidence: {
    id: 'tilted_subsidence',
    title: 'Просевший Сектор',
    subtitle: 'Накренившиеся стены и нависшие балки над широкими разломами',
    skyColor: new THREE.Color(0x545149),
    fogNearColor: new THREE.Color(0x32302b),
    fogHorizonColor: new THREE.Color(0x5b584f),
    abyssColor: new THREE.Color(0x060605),
    shaftColor: new THREE.Color(0x9e9a8d),
    woodTint: new THREE.Color(0.95, 0.93, 0.88),
    hemiSkyColor: new THREE.Color(0x9b978c),
    hemiGroundColor: new THREE.Color(0x171613),
    hemiIntensity: 0.96,
    dirColor: new THREE.Color(0xbdb8ab),
    dirIntensity: 0.92,
    fogDensity: 0.0086,
    exposure: 0.98,
    droneDarkness: 0.64,
    droneDissonance: 0.76,
    fluorescentHum: 0.18,
    highLatticeAir: 0.44,
  },

  catalog_well: {
    id: 'catalog_well',
    title: 'Картотечный Колодец',
    subtitle: 'Бесконечные ярусы выдвинутых архивных ящиков над пропастью',
    skyColor: new THREE.Color(0x2d2f2b),
    fogNearColor: new THREE.Color(0x1d1e1b),
    fogHorizonColor: new THREE.Color(0x383a35),
    abyssColor: new THREE.Color(0x040403),
    shaftColor: new THREE.Color(0x878a7f),
    woodTint: new THREE.Color(0.84, 0.82, 0.78),
    hemiSkyColor: new THREE.Color(0x7c8076),
    hemiGroundColor: new THREE.Color(0x10110f),
    hemiIntensity: 0.82,
    dirColor: new THREE.Color(0xa6a89c),
    dirIntensity: 0.76,
    fogDensity: 0.0106,
    exposure: 0.95,
    droneDarkness: 0.82,
    droneDissonance: 0.78,
    fluorescentHum: 0.25,
    highLatticeAir: 0.18,
  },

  monolith_collapse: {
    id: 'monolith_collapse',
    title: 'Зал Коллапса',
    subtitle: 'Поваленные друг на друга тридцатиметровые монолиты стеллажей',
    skyColor: new THREE.Color(0x5b5b56),
    fogNearColor: new THREE.Color(0x33322e),
    fogHorizonColor: new THREE.Color(0x676660),
    abyssColor: new THREE.Color(0x050504),
    shaftColor: new THREE.Color(0xa9a79d),
    woodTint: new THREE.Color(0.92, 0.88, 0.82),
    hemiSkyColor: new THREE.Color(0xa1a096),
    hemiGroundColor: new THREE.Color(0x161513),
    hemiIntensity: 0.98,
    dirColor: new THREE.Color(0xc5c2b6),
    dirIntensity: 0.96,
    fogDensity: 0.0078,
    exposure: 0.99,
    droneDarkness: 0.68,
    droneDissonance: 0.82,
    fluorescentHum: 0.0,
    highLatticeAir: 0.68,
  },

  paper_bindery: {
    id: 'paper_bindery',
    title: 'Бумагохранилище',
    subtitle: 'Слоистые стопки неразрезанной бумаги, прессы и провисающие сушащиеся листы',
    skyColor: new THREE.Color(0x7d8588),
    fogNearColor: new THREE.Color(0x4b5154),
    fogHorizonColor: new THREE.Color(0x889194),
    abyssColor: new THREE.Color(0x080a0b),
    shaftColor: new THREE.Color(0xc4cccf),
    woodTint: new THREE.Color(1.18, 1.16, 1.13),
    hemiSkyColor: new THREE.Color(0xbec6c9),
    hemiGroundColor: new THREE.Color(0x212426),
    hemiIntensity: 1.12,
    dirColor: new THREE.Color(0xd6dedf),
    dirIntensity: 1.02,
    fogDensity: 0.0079,
    exposure: 1.01,
    droneDarkness: 0.46,
    droneDissonance: 0.52,
    fluorescentHum: 0.34,
    highLatticeAir: 0.58,
  },

  reading_amphitheater: {
    id: 'reading_amphitheater',
    title: 'Читальный Амфитеатр',
    subtitle: 'Концентрические ярусы пустых дубовых столов вокруг чёрной воронки',
    skyColor: new THREE.Color(0x3f3c37),
    fogNearColor: new THREE.Color(0x252320),
    fogHorizonColor: new THREE.Color(0x4c4842),
    abyssColor: new THREE.Color(0x040403),
    shaftColor: new THREE.Color(0x9e9587),
    woodTint: new THREE.Color(0.80, 0.75, 0.70),
    hemiSkyColor: new THREE.Color(0x918a7e),
    hemiGroundColor: new THREE.Color(0x13110f),
    hemiIntensity: 0.90,
    dirColor: new THREE.Color(0xb8afa0),
    dirIntensity: 0.88,
    fogDensity: 0.0088,
    exposure: 0.97,
    droneDarkness: 0.74,
    droneDissonance: 0.64,
    fluorescentHum: 0.08,
    highLatticeAir: 0.36,
  },
};

export interface ZoneSample {
  primary: ZoneId;
  secondary: ZoneId;
  blend: number;
  seamIntensity: number;
}

const DEEP_ZONES: ZoneId[] = [
  'enclosed_portals',
  'pale_birch_vault',
  'cathedral_atrium',
  'tilted_subsidence',
  'lattice_canopy',
  'vertigo_canyon',
  'fluorescent_void',
  'catalog_well',
  'monolith_collapse',
  'paper_bindery',
  'reading_amphitheater',
];

const ENTRANCE_FRONT_Z = -2.60;

/**
 * Samples the architectural sub-space archetype inside ANY zone so existing and new zones
 * continuously vary between dense corridors, open vertical shafts, fallen diagonal ramps,
 * and chasm-facing overlook balconies.
 */
export function sampleSubSpaceAt(wx: number, wz: number, seed: number): SubSpaceType {
  const n1 = fbm2D(wx * 0.032 + 11.4, wz * 0.032 - 7.9, seed + 811, 2);
  const n2 = fbm2D(wx * 0.027 - 23.1, wz * 0.027 + 15.6, seed + 829, 2);
  if (n1 > 0.65) return 'shaft_well';
  if (n1 < 0.34 && n2 > 0.54) return 'fallen_ramp';
  if (n2 < 0.33) return 'overlook_balcony';
  return 'corridor';
}

/** Atmosphere follows the actual architectural composition, not an unrelated Voronoi label. */
export function sampleZoneAt(wx:number,wz:number,seed:number):ZoneSample {
  const [mx,mz]=spaceCoordinates(wx,wz),primary=spaceTheme(mx,mz,seed);
  const lx=wx-mx*SPACE_SIZE,lz=wz-mz*SPACE_SIZE;
  const dx=SPACE_SIZE/2-Math.abs(lx),dz=SPACE_SIZE/2-Math.abs(lz),distance=Math.min(dx,dz);
  const secondary=distance<9?spaceTheme(mx+(dx<dz?Math.sign(lx):0),mz+(dz<=dx?Math.sign(lz):0),seed):primary;
  const blend=secondary===primary?0:Math.max(0,(9-distance)/18);
  return {primary,secondary,blend,seamIntensity:blend*2};
}

export function sampleLegacyZoneAt(wx: number, wz: number, seed: number): ZoneSample {
  const distEntrance = Math.hypot(wx, wz - ENTRANCE_FRONT_Z);

  if (distEntrance < 34.0) {
    return {
      primary: 'entrance_amber',
      secondary: 'entrance_amber',
      blend: 0,
      seamIntensity: 0,
    };
  }

  // Domain-warped Voronoi territories (~82m cell spacing so all 12 sectors appear organically!)
  const scale = 1.0 / 82.0;
  const warpX = (fbm2D(wx * 0.014, wz * 0.014, seed + 401, 2) - 0.5) * 0.52;
  const warpZ = (fbm2D(wx * 0.014 + 31.7, wz * 0.014 - 19.3, seed + 409, 2) - 0.5) * 0.52;

  const px = wx * scale + warpX;
  const pz = (wz - ENTRANCE_FRONT_Z) * scale + warpZ;

  const ix = Math.floor(px);
  const iz = Math.floor(pz);

  let bestD1 = 999;
  let bestD2 = 999;
  let bestZone1: ZoneId = 'enclosed_portals';
  let bestZone2: ZoneId = 'pale_birch_vault';

  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cz = iz + dz;

      const h1 = Math.sin(cx * 127.1 + cz * 311.7 + (seed % 997)) * 43758.5453;
      const h2 = Math.sin(cx * 269.5 + cz * 183.3 + (seed % 991)) * 43758.5453;
      const jx = cx + 0.18 + (h1 - Math.floor(h1)) * 0.64;
      const jz = cz + 0.18 + (h2 - Math.floor(h2)) * 0.64;

      const d = Math.hypot(px - jx, pz - jz);

      // Arrange all 11 deep zones in the first rings around Entrance, then hash seamlessly beyond!
      let cellZone: ZoneId;
      if (cx === 0 && cz === -1) {
        cellZone = 'enclosed_portals';
      } else if (cx === -1 && cz === -1) {
        cellZone = 'pale_birch_vault';
      } else if (cx === 1 && cz === -1) {
        cellZone = 'cathedral_atrium';
      } else if (cx === 0 && cz === -2) {
        cellZone = 'monolith_collapse';
      } else if (cx === -1 && cz === -2) {
        cellZone = 'paper_bindery';
      } else if (cx === 1 && cz === -2) {
        cellZone = 'reading_amphitheater';
      } else if (cx === 2 && cz === -1) {
        cellZone = 'vertigo_canyon';
      } else if (cx === -2 && cz === -1) {
        cellZone = 'catalog_well';
      } else if (cx === 0 && cz === -3) {
        cellZone = 'tilted_subsidence';
      } else if (cx === -1 && cz === -3) {
        cellZone = 'lattice_canopy';
      } else if (cx === 1 && cz === -3) {
        cellZone = 'fluorescent_void';
      } else {
        const idx = Math.floor(hash2i(cx, cz, seed + 619) * DEEP_ZONES.length) % DEEP_ZONES.length;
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

  if (distEntrance < 54.0) {
    const t = smoothRange(34.0, 54.0, distEntrance);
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

  const edgeDelta = clamp((bestD2 - bestD1) / 0.20, 0, 1);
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
  public woodTint = new THREE.Color(1, 1, 1);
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
    this.woodTint.copy(a.woodTint).lerp(b.woodTint, t);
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
