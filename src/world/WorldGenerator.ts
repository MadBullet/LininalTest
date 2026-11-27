import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import {
  hash2i,
  fbm2D,
  clamp,
  lerp,
  smoothRange,
} from '../math/SeededRandom';
import { ProceduralTextureLibrary } from '../graphics/ProceduralTextures';
import { AtmosphereUniforms, applyLiminalAtmosphere } from '../graphics/AtmosphereShader';
import { SoundEngine, SurfaceMaterial } from '../audio/SoundEngine';
import { DREAM_FRAGMENTS } from './DreamLore';
import { sampleZoneAt, ZoneId } from './ZoneSystem';

// Core architectural dimensions:
// 0.90m shelf top + 1.00m clear chasm = 1.90m universal lattice pitch
export const SHELF_WIDTH = 0.90;
export const CHASM_GAP = 1.00;
export const GRID_PITCH = SHELF_WIDTH + CHASM_GAP; // 1.90m
export const CEILING_Y = 11.2; // Baseline reference ceiling at entrance
export const ENTRANCE_FRONT_Z = -2.60;
export const FIRST_ROW_Z = ENTRANCE_FRONT_Z - CHASM_GAP - SHELF_WIDTH * 0.5; // -4.05m

const CHUNK_CELLS = 12; // 22.80m per detailed chunk
export const CHUNK_SIZE = CHUNK_CELLS * GRID_PITCH;
const SUPER_CELLS = 28; // 53.2m per far-horizon superchunk
const SUPER_SIZE = SUPER_CELLS * GRID_PITCH;
const ABYSS_SHELF_HEIGHT = 155.0;
const UPPER_VOID_TOP_Y = 44.0;

export interface AABBCollider {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  surface: SurfaceMaterial;
  climbable: boolean;
}

export interface InteractiveBeacon {
  id: string;
  position: THREE.Vector3;
  kindled: boolean;
  alwaysLit: boolean;
  fragmentIndex: number;
  bulbMesh: THREE.Mesh;
  haloSprite: THREE.Sprite;
  folioGroup: THREE.Group | null;
}

interface FlickeringFixture {
  pos: THREE.Vector3;
  tubeMesh: THREE.Mesh;
  halo: THREE.Sprite;
  phase: number;
  brokenSeverity: number; // 0 = steady fluorescent, >0 = flickering & buzzing!
  currentBrightness: number;
  isCoolTube: boolean;
}

interface MutableRealityProp {
  group: THREE.Group;
  posA: THREE.Vector3;
  posB: THREE.Vector3;
  rotYA: number;
  rotYB: number;
  stateB: boolean;
  seenCurrentState: boolean;
  behindTimer: number;
}

interface WhisperNode {
  pos: THREE.Vector3;
  cooldown: number;
}

export interface CellSample {
  occupied: boolean;
  topY: number;
  orientation: 'X' | 'Z';
  /** True when adjacent shelves fuse flush together into wide 2x/3x walkable platforms! */
  widePlatform: boolean;
  /** True when bookcase slices continuously from the bottomless abyss all the way through the upper ceiling! */
  pierceCeiling: boolean;
  /** Bottom Y of overhead 3D hanging bookcase / lintel above this cell (null = open sky/lattice shaft!) */
  ceilingBottomY: number | null;
  /** Zone III multi-tier overhead wooden/book lattice trusses */
  hasOpenLatticeTruss: boolean;
  /** Cold linear fluorescent tube mounted under the hanging ceiling block */
  hasFluorescentTube: boolean;
  isBeaconPeak: boolean;
  beaconAlwaysLit: boolean;
  isDeepTerrace: boolean;
  zoneId: ZoneId;
  seamIntensity: number;
}

interface LowerSegment {
  cx: number;
  cz: number;
  sx: number;
  sz: number;
  topY: number;
  pierceCeiling: boolean;
  orientation: 'X' | 'Z';
  seamIntensity: number;
}

interface CeilingBlock {
  cx: number;
  cz: number;
  sx: number;
  sz: number;
  bottomY: number;
  hasFluorescent: boolean;
  orientation: 'X' | 'Z';
}

interface NearChunkData {
  key: string;
  cx: number;
  cz: number;
  group: THREE.Group;
  colliders: AABBCollider[];
  beacons: InteractiveBeacon[];
  flickers: FlickeringFixture[];
  mutables: MutableRealityProp[];
  whispers: WhisperNode[];
}

export type GraphicsQuality = 'ultra' | 'high' | 'medium';

export class WorldGenerator {
  private scene: THREE.Scene;
  private textures: ProceduralTextureLibrary;
  private atmosphere: AtmosphereUniforms;
  private sound: SoundEngine;
  private seed: number;

  // Materials
  private bookcaseMat!: THREE.MeshStandardMaterial;
  private woodMat!: THREE.MeshStandardMaterial;
  private ceilingMat!: THREE.MeshStandardMaterial;
  private marbleMat!: THREE.MeshStandardMaterial;
  private marbleOpaqueMat!: THREE.MeshStandardMaterial;
  private bulbLitMat!: THREE.MeshBasicMaterial;
  private bulbDimMat!: THREE.MeshBasicMaterial;
  private tubeSteadyMat!: THREE.MeshBasicMaterial;
  private bronzeMat!: THREE.MeshStandardMaterial;
  private pageMat!: THREE.MeshStandardMaterial;
  private abyssSparkMat!: THREE.MeshBasicMaterial;

  // Unit geometries
  private topAlignedBoxGeo!: THREE.BoxGeometry;
  private bottomAlignedBoxGeo!: THREE.BoxGeometry; // Bottom at Y=0, extends UP to Y=+1 (for 3D hanging ceiling blocks!)
  private centerBoxGeo!: THREE.BoxGeometry;
  private lampCylinderGeo!: THREE.CylinderGeometry;
  private lampBaseGeo!: THREE.CylinderGeometry;

  // Entrance Terrace permanent objects
  private entranceGroup = new THREE.Group();
  private entranceReflector: Reflector | null = null;
  private entranceColliders: AABBCollider[] = [];
  private entranceBeacons: InteractiveBeacon[] = [];

  // Recursive Fall ceiling breakthrough shaft
  private ceilingShaftGroup = new THREE.Group();
  private ceilingHolePos: { x: number; z: number; active: boolean } = { x: 0, z: 0, active: false };

  // Dynamic PointLight pool (shared between Beacons & Closest Fluorescent Tubes!)
  private dynamicLightPool: THREE.PointLight[] = [];

  // Active streamed chunks
  private nearChunks = new Map<string, NearChunkData>();
  private farSuperChunks = new Map<string, THREE.Group>();
  private kindledBeaconIds = new Set<string>();

  // Spatial AABB collider hash
  private spatialGrid = new Map<string, AABBCollider[]>();
  private readonly spatialCellSize = 4.0;

  private nearRadius = 4; // ~92m full 3D architectural detail
  private farRadius = 5;  // ~270m megastructure horizon
  private quality: GraphicsQuality = 'ultra';
  private globalRealityShiftCooldown = 8.0;
  private globalBuzzCooldown = 0.0;

  constructor(
    scene: THREE.Scene,
    textures: ProceduralTextureLibrary,
    atmosphere: AtmosphereUniforms,
    sound: SoundEngine,
    seed: number
  ) {
    this.scene = scene;
    this.textures = textures;
    this.atmosphere = atmosphere;
    this.sound = sound;
    this.seed = seed;

    this.initGeometriesAndMaterials();
    this.initDynamicLightPool();
    this.scene.add(this.ceilingShaftGroup);
    this.buildEntranceArchitecture();
  }

  public getSeed(): number {
    return this.seed;
  }

  public getKindledCount(): number {
    return this.kindledBeaconIds.size;
  }

  public setQuality(q: GraphicsQuality): void {
    this.quality = q;
    if (q === 'ultra') {
      this.nearRadius = 4;
      this.farRadius = 5;
    } else if (q === 'high') {
      this.nearRadius = 3;
      this.farRadius = 4;
    } else {
      this.nearRadius = 3;
      this.farRadius = 3;
    }
    if (this.entranceReflector) {
      this.entranceReflector.visible = q !== 'medium';
      this.marbleMat.transparent = q !== 'medium';
      this.marbleMat.opacity = q !== 'medium' ? 0.78 : 1.0;
    }
  }

  private initGeometriesAndMaterials(): void {
    this.topAlignedBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.topAlignedBoxGeo.translate(0, -0.5, 0);

    this.bottomAlignedBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.bottomAlignedBoxGeo.translate(0, 0.5, 0);

    this.centerBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.lampCylinderGeo = new THREE.CylinderGeometry(0.17, 0.19, 0.36, 14);
    this.lampBaseGeo = new THREE.CylinderGeometry(0.22, 0.25, 0.09, 14);

    this.bookcaseMat = new THREE.MeshStandardMaterial({
      map: this.textures.bookcase.map,
      normalMap: this.textures.bookcase.normalMap,
      normalScale: new THREE.Vector2(1.35, 1.35),
      roughnessMap: this.textures.bookcase.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
    });
    applyLiminalAtmosphere(this.bookcaseMat, this.atmosphere, 'bookcase', 'books');

    this.woodMat = new THREE.MeshStandardMaterial({
      map: this.textures.wood.map,
      normalMap: this.textures.wood.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughnessMap: this.textures.wood.roughnessMap,
      roughness: 0.92,
      metalness: 0.04,
    });
    applyLiminalAtmosphere(this.woodMat, this.atmosphere, 'wood', 'oak');

    this.ceilingMat = new THREE.MeshStandardMaterial({
      map: this.textures.ceilingBooks.map,
      normalMap: this.textures.ceilingBooks.normalMap,
      normalScale: new THREE.Vector2(1.4, 1.4),
      roughnessMap: this.textures.ceilingBooks.roughnessMap,
      roughness: 0.95,
      metalness: 0.04,
    });
    applyLiminalAtmosphere(this.ceilingMat, this.atmosphere, 'bookcase', 'ceil3d');

    this.marbleMat = new THREE.MeshStandardMaterial({
      map: this.textures.marble.map,
      normalMap: this.textures.marble.normalMap,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: this.textures.marble.roughnessMap,
      roughness: 0.34,
      metalness: 0.08,
      transparent: true,
      opacity: 0.78,
    });
    applyLiminalAtmosphere(this.marbleMat, this.atmosphere, 'marble', 'marb_refl');

    this.marbleOpaqueMat = new THREE.MeshStandardMaterial({
      map: this.textures.marble.map,
      normalMap: this.textures.marble.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: this.textures.marble.roughnessMap,
      roughness: 0.32,
      metalness: 0.08,
    });
    applyLiminalAtmosphere(this.marbleOpaqueMat, this.atmosphere, 'marble', 'marb_opq');

    this.bulbLitMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xfff1d6),
    });

    this.bulbDimMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x8a643d),
    });

    this.tubeSteadyMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xdcf2ff),
    });

    this.bronzeMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x26211c),
      roughness: 0.45,
      metalness: 0.62,
    });
    applyLiminalAtmosphere(this.bronzeMat, this.atmosphere, 'none', 'bronze');

    this.pageMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xdad0be),
      roughness: 0.88,
      metalness: 0.0,
      emissive: new THREE.Color(0x241e16),
      emissiveIntensity: 0.30,
    });
    applyLiminalAtmosphere(this.pageMat, this.atmosphere, 'none', 'page');

    this.abyssSparkMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xe6b473),
    });
  }

  private initDynamicLightPool(): void {
    // 8 pooled dynamic point lights smoothly assigned to closest beacons & ceiling fluorescent tubes!
    for (let i = 0; i < 8; i++) {
      const pl = new THREE.PointLight(0xffcb85, 0, 25, 1.65);
      pl.castShadow = false;
      this.scene.add(pl);
      this.dynamicLightPool.push(pl);
    }
  }

  public setCeilingBreakthroughHole(active: boolean, x = 0, z = 0): void {
    this.ceilingHolePos = { x, z, active };
    this.ceilingShaftGroup.clear();
    if (!active) return;

    // Build a 4-walled vertical book shaft high above the ceiling opening so player plunges down through it!
    const holeHalf = 3.2;
    const shaftBottom = 14.0;
    const shaftHeight = 32.0;
    const wallThick = 0.95;
    const walls: Array<[number, number, number, number]> = [
      [x, z - holeHalf - wallThick * 0.5, holeHalf * 2 + wallThick * 2, wallThick],
      [x, z + holeHalf + wallThick * 0.5, holeHalf * 2 + wallThick * 2, wallThick],
      [x - holeHalf - wallThick * 0.5, z, wallThick, holeHalf * 2],
      [x + holeHalf + wallThick * 0.5, z, wallThick, holeHalf * 2],
    ];
    for (const [wx, wz, sx, sz] of walls) {
      const m = new THREE.Mesh(this.bottomAlignedBoxGeo, this.bookcaseMat);
      m.position.set(wx, shaftBottom, wz);
      m.scale.set(sx, shaftHeight, sz);
      this.ceilingShaftGroup.add(m);
    }
  }

  private buildEntranceArchitecture(): void {
    this.entranceGroup.clear();
    this.entranceColliders = [];
    this.entranceBeacons = [];

    const terraceW = 17.1;
    const terraceD = 12.6;
    const terraceCenterZ = ENTRANCE_FRONT_Z + terraceD * 0.5;

    // 1. Opaque Stone Pier
    const terracePier = new THREE.Mesh(this.topAlignedBoxGeo, this.marbleOpaqueMat);
    terracePier.position.set(0, -0.015, terraceCenterZ);
    terracePier.scale.set(terraceW, ABYSS_SHELF_HEIGHT, terraceD);
    this.entranceGroup.add(terracePier);

    // 2. Planar Reflector
    const reflGeo = new THREE.PlaneGeometry(terraceW, terraceD);
    this.entranceReflector = new Reflector(reflGeo, {
      clipBias: 0.003,
      textureWidth: Math.min(1024, window.innerWidth),
      textureHeight: Math.min(1024, window.innerHeight),
      color: 0x5c4a38,
    });
    this.entranceReflector.rotation.x = -Math.PI / 2;
    this.entranceReflector.position.set(0, 0.0, terraceCenterZ);
    this.entranceGroup.add(this.entranceReflector);

    // 3. Marble Top Veneer
    const topVeneerGeo = new THREE.PlaneGeometry(terraceW, terraceD);
    topVeneerGeo.rotateX(-Math.PI / 2);
    const terraceTopVeneer = new THREE.Mesh(topVeneerGeo, this.marbleMat);
    terraceTopVeneer.position.set(0, 0.003, terraceCenterZ);
    terraceTopVeneer.renderOrder = 1;
    this.entranceGroup.add(terraceTopVeneer);

    const lipMesh = new THREE.Mesh(this.centerBoxGeo, this.woodMat);
    lipMesh.position.set(0, -0.12, ENTRANCE_FRONT_Z + 0.08);
    lipMesh.scale.set(terraceW, 0.24, 0.22);
    this.entranceGroup.add(lipMesh);

    this.entranceColliders.push({
      minX: -terraceW * 0.5,
      maxX: terraceW * 0.5,
      minY: -40.0,
      maxY: 0.0,
      minZ: ENTRANCE_FRONT_Z,
      maxZ: ENTRANCE_FRONT_Z + terraceD,
      surface: 'marble',
      climbable: true,
    });

    // 4. Full-height Entrance Walls piercing straight through the upper ceiling!
    const wallSpecs: Array<{ x: number; z: number; sx: number; sz: number }> = [
      { x: -terraceW * 0.5 - 0.45, z: terraceCenterZ, sx: 0.95, sz: terraceD + 1.2 },
      { x: terraceW * 0.5 + 0.45, z: terraceCenterZ, sx: 0.95, sz: terraceD + 1.2 },
      { x: 0, z: ENTRANCE_FRONT_Z + terraceD + 0.45, sx: terraceW + 1.9, sz: 0.95 },
    ];

    for (const w of wallSpecs) {
      const wallBooks = new THREE.Mesh(this.topAlignedBoxGeo, this.bookcaseMat);
      wallBooks.position.set(w.x, 26.0, w.z);
      wallBooks.scale.set(w.sx, 86.0, w.sz);
      this.entranceGroup.add(wallBooks);

      this.entranceColliders.push({
        minX: w.x - w.sx * 0.5,
        maxX: w.x + w.sx * 0.5,
        minY: -20,
        maxY: 26.0,
        minZ: w.z - w.sz * 0.5,
        maxZ: w.z + w.sz * 0.5,
        surface: 'wood',
        climbable: false,
      });
    }

    // Stepped 3D Book-Ceiling Bays directly above the Entrance Terrace (non-flat coffered heights!)
    for (let bz = -1; bz <= 3; bz++) {
      for (let bx = -2; bx <= 2; bx++) {
        const cx = bx * 3.4;
        const cz = ENTRANCE_FRONT_Z + 1.6 + bz * 2.8;
        const stepH = 10.4 + ((Math.abs(bx) + bz) % 3) * 0.65;
        const ceilBlock = new THREE.Mesh(this.bottomAlignedBoxGeo, this.ceilingMat);
        ceilBlock.position.set(cx, stepH, cz);
        ceilBlock.scale.set(3.25, 16.0, 2.65);
        this.entranceGroup.add(ceilBlock);
      }
    }

    // Warm plinth sconces along entrance terrace edges
    const sconceCoords: Array<[number, number]> = [
      [-8.15, -1.6],
      [-8.15, 2.8],
      [8.15, -1.6],
      [8.15, 2.8],
    ];
    for (const [sx, sz] of sconceCoords) {
      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.textures.glowSprite,
          color: 0xf2b26b,
          blending: THREE.AdditiveBlending,
          transparent: true,
          opacity: 0.65,
          depthWrite: false,
        })
      );
      glow.position.set(sx, 0.28, sz);
      glow.scale.set(1.5, 1.1, 1.0);
      this.entranceGroup.add(glow);

      const miniBulb = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), this.bulbLitMat);
      miniBulb.position.set(sx, 0.16, sz);
      this.entranceGroup.add(miniBulb);
    }

    const entranceLightL = new THREE.PointLight(0xebb071, 2.1, 22, 1.6);
    entranceLightL.position.set(-6.8, 1.6, -1.2);
    this.entranceGroup.add(entranceLightL);

    const entranceLightR = new THREE.PointLight(0xebb071, 2.1, 22, 1.6);
    entranceLightR.position.set(6.8, 1.6, -1.2);
    this.entranceGroup.add(entranceLightR);

    // Pedestal with first Folio near entrance right corner
    const pedestalX = 4.8;
    const pedestalZ = -1.35;
    const ped = new THREE.Mesh(this.topAlignedBoxGeo, this.woodMat);
    ped.position.set(pedestalX, 0.96, pedestalZ);
    ped.scale.set(0.62, 0.96, 0.48);
    this.entranceGroup.add(ped);
    this.entranceColliders.push({
      minX: pedestalX - 0.32,
      maxX: pedestalX + 0.32,
      minY: 0,
      maxY: 0.98,
      minZ: pedestalZ - 0.25,
      maxZ: pedestalZ + 0.25,
      surface: 'wood',
      climbable: false,
    });

    const entranceBeacon = this.createBeaconObject(
      'entrance_lectern',
      new THREE.Vector3(pedestalX, 0.96, pedestalZ),
      true,
      0,
      this.entranceGroup
    );
    this.entranceBeacons.push(entranceBeacon);

    this.registerInitialColliders();
    this.scene.add(this.entranceGroup);
  }

  /**
   * Universal Procedural Megastructure Evaluator for cell (gx, gz):
   * Implements:
   *  - 5 Distinct Reference-Photo Zones with smooth stitched borders ("склейки")
   *  - 50% Walking / 50% Parkour: Long continuous intersecting shelf ridges + wide 2x/3x merged platforms!
   *  - Dense high bookcase walls blocking distant sightlines + walk-through rectangular bookcase portals (NO doors!)
   *  - Non-flat 3D variable-height hanging ceiling bookcases + shelves piercing both abyss & ceiling!
   */
  public evaluateGridCell(gx: number, gz: number): CellSample {
    const wx = gx * GRID_PITCH;
    const wz = FIRST_ROW_Z + gz * GRID_PITCH;

    // Clear space for Recursive Fall ceiling breakthrough shaft when active!
    const inFallHole =
      this.ceilingHolePos.active &&
      Math.abs(wx - this.ceilingHolePos.x) < 3.4 &&
      Math.abs(wz - this.ceilingHolePos.z) < 3.4;

    // Inside Entrance Terrace footprint: handled by permanent EntranceGroup
    if (wz > ENTRANCE_FRONT_Z - 0.3 && wz < 10.9 && Math.abs(wx) < 9.7) {
      return {
        occupied: false,
        topY: 0,
        orientation: 'X',
        widePlatform: false,
        pierceCeiling: false,
        ceilingBottomY: null,
        hasOpenLatticeTruss: false,
        hasFluorescentTube: false,
        isBeaconPeak: false,
        beaconAlwaysLit: false,
        isDeepTerrace: false,
        zoneId: 'entrance_amber',
        seamIntensity: 0,
      };
    }

    const forwardSteps = -gz;
    const distFromEntrance = Math.hypot(wx, wz - ENTRANCE_FRONT_Z);
    const zoneSample = sampleZoneAt(wx, wz, this.seed);
    const zone = zoneSample.primary;
    const seam = zoneSample.seamIntensity;

    // Compute variable 3D ceiling underside height for this cell based on Zone & noise!
    const ceilBottomY = inFallHole ? null : this.computeVariableCeilingY(gx, gz, zone, seam);
    const hasOpenLatticeTruss = !inFallHole && zone === 'lattice_canopy';
    const hasFluorescentTube =
      !inFallHole &&
      ceilBottomY !== null &&
      (zone === 'fluorescent_void' || (seam > 0.45 && zoneSample.secondary === 'fluorescent_void')) &&
      Math.abs(gx) % 3 === 1 &&
      Math.abs(gz) % 4 === 1;

    // =========================================================================
    // ZONE I: ENTRANCE STEPPED CASCADE (forwardSteps -4..22, |gx| <= 8)
    // =========================================================================
    if (forwardSteps >= -4 && forwardSteps <= 22 && Math.abs(gx) <= 8) {
      const absGx = Math.abs(gx);
      const macroBaseY = this.sampleMacroElevation(gx, gz, distFromEntrance);
      const zoneBlend = smoothRange(14, 22, forwardSteps);

      if (absGx >= 5 && forwardSteps >= 0) {
        const flankOut = absGx - 5;
        const rawFlankY = clamp(5.2 + flankOut * 1.55 - forwardSteps * 0.54, -7.2, 9.4);
        const flankTopY = lerp(rawFlankY, macroBaseY, zoneBlend);
        const isIconicLeftLamp = gx === -5 && forwardSteps === 2;
        const isIconicRightLamp = gx === 6 && forwardSteps === 6;
        const pierce = flankOut >= 2 && forwardSteps < 6;

        return {
          occupied: true,
          topY: flankTopY,
          orientation: 'Z',
          widePlatform: false,
          pierceCeiling: pierce,
          ceilingBottomY: ceilBottomY,
          hasOpenLatticeTruss: false,
          hasFluorescentTube: false,
          isBeaconPeak: isIconicLeftLamp || isIconicRightLamp,
          beaconAlwaysLit: true,
          isDeepTerrace: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }

      if (forwardSteps < 0 && absGx >= 6) {
        return {
          occupied: true,
          topY: 8.5,
          orientation: 'Z',
          widePlatform: false,
          pierceCeiling: true,
          ceilingBottomY: ceilBottomY,
          hasOpenLatticeTruss: false,
          hasFluorescentTube: false,
          isBeaconPeak: false,
          beaconAlwaysLit: false,
          isDeepTerrace: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }

      if (forwardSteps >= 0 && absGx <= 4) {
        const forwardDrop = Math.min(forwardSteps, 15) * 0.45;
        const centerBowl = (4 - absGx) * 0.19 * smoothRange(1, 7, forwardSteps);
        const rawCascadeY = -0.26 - forwardDrop - centerBowl;
        const topY = lerp(rawCascadeY, macroBaseY, zoneBlend);

        // At bottom of entrance steps (forwardSteps 15..20), form a welcoming 3-cell wide landing platform!
        const isBottomLanding = forwardSteps >= 15 && forwardSteps <= 19 && absGx <= 1;
        const breakHash = hash2i(gx, gz, this.seed + 71);
        const isCrossBreak =
          !isBottomLanding &&
          absGx > 0 &&
          forwardSteps >= 4 &&
          forwardSteps <= 14 &&
          breakHash < 0.14;

        return {
          occupied: !isCrossBreak,
          topY,
          orientation: forwardSteps < 13 ? 'X' : 'Z',
          widePlatform: isBottomLanding,
          pierceCeiling: false,
          ceilingBottomY: ceilBottomY,
          hasOpenLatticeTruss: false,
          hasFluorescentTube: false,
          isBeaconPeak: gx === 0 && forwardSteps === 17,
          beaconAlwaysLit: false,
          isDeepTerrace: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }
    }

    // =========================================================================
    // INFINITE MULTI-ZONE LABYRINTH (50% Walking Ridges & Platforms / 50% Parkour!)
    // =========================================================================
    const baseY = this.sampleMacroElevation(gx, gz, distFromEntrance);
    const detailHash = hash2i(gx, gz, this.seed + 2029);

    // 1. Rare Sunken Stone Reading Islands (in deeper regions > 175m)
    const terrBlockX = Math.floor((gx + 8) / 44);
    const terrBlockZ = Math.floor((gz + 8) / 44);
    if (distFromEntrance > 175 && hash2i(terrBlockX, terrBlockZ, this.seed + 9901) < 0.28) {
      const cgx = terrBlockX * 44 + 22;
      const cgz = terrBlockZ * 44 + 22;
      if (Math.abs(gx - cgx) <= 2 && Math.abs(gz - cgz) <= 2) {
        const islandY = this.sampleMacroElevation(cgx, cgz, distFromEntrance);
        return {
          occupied: true,
          topY: islandY,
          orientation: 'X',
          widePlatform: true,
          pierceCeiling: false,
          ceilingBottomY: ceilBottomY !== null ? Math.max(ceilBottomY, islandY + 7.5) : null,
          hasOpenLatticeTruss,
          hasFluorescentTube,
          isBeaconPeak: gx === cgx && gz === cgz,
          beaconAlwaysLit: false,
          isDeepTerrace: true,
          zoneId: zone,
          seamIntensity: seam,
        };
      }
    }

    // 2. Intersecting Continuous Walkable Ridges & Wide Double/Triple Merged Platforms!
    const network = this.evaluateWalkableRidgeNetwork(gx, gz);
    if (network.onRidge) {
      // Check if a towering Portal Wall crosses this ridge (Photo 4 nested portals — NO doors, pure archway!)
      const isPortalCrossing =
        (zone === 'enclosed_portals' || seam > 0.35) &&
        ((network.axis === 'Z' && Math.abs(gz) % 14 === 0) ||
          (network.axis === 'X' && Math.abs(gx) % 14 === 0));

      const walkY = baseY + (network.isWideHub ? 0.0 : (detailHash - 0.5) * 0.18);
      // Portal lintel hangs 5.0m above the walkway so you walk/jump cleanly underneath a massive bookcase arch!
      const portalLintelY = isPortalCrossing ? walkY + 5.0 : ceilBottomY;

      return {
        occupied: !network.isIntentionalJumpGap,
        topY: walkY,
        orientation: network.axis,
        widePlatform: network.isWideHub,
        pierceCeiling: false,
        ceilingBottomY: inFallHole ? null : portalLintelY,
        hasOpenLatticeTruss,
        hasFluorescentTube,
        isBeaconPeak: network.isHubCenter && hash2i(gx, gz, this.seed + 613) < 0.42,
        beaconAlwaysLit: false,
        isDeepTerrace: false,
        zoneId: zone,
        seamIntensity: seam,
      };
    }

    // 3. Stepped Climbable Beacon Towers (rewarding parkour side-ascents!)
    const towerPeriod = 24;
    const tx = Math.floor(gx / towerPeriod);
    const tz = Math.floor(gz / towerPeriod);
    const towerRoll = hash2i(tx, tz, this.seed + 4409);
    if (distFromEntrance > 46 && towerRoll < 0.56) {
      const peakGx = tx * towerPeriod + 6 + Math.floor(hash2i(tx, tz, this.seed + 4421) * 12);
      const peakGz = tz * towerPeriod + 6 + Math.floor(hash2i(tx, tz, this.seed + 4447) * 12);
      const cheb = Math.max(Math.abs(gx - peakGx), Math.abs(gz - peakGz));
      if (cheb <= 2) {
        const peakBase = this.sampleMacroElevation(peakGx, peakGz, distFromEntrance);
        const tier = 2 - cheb; // 0..2
        const stepTopY = peakBase + 0.85 + tier * 1.02;
        const safeCeil = ceilBottomY !== null ? Math.max(ceilBottomY, stepTopY + 4.8) : null;
        return {
          occupied: true,
          topY: stepTopY,
          orientation: cheb % 2 === 0 ? 'Z' : 'X',
          widePlatform: cheb === 0, // Wide 1.9m x 1.9m summit crown!
          pierceCeiling: false,
          ceilingBottomY: inFallHole ? null : safeCeil,
          hasOpenLatticeTruss,
          hasFluorescentTube,
          isBeaconPeak: cheb === 0,
          beaconAlwaysLit: towerRoll < 0.20,
          isDeepTerrace: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }
    }

    // 4. Zone-Specific Dense Flanking Architecture & Sightline-Blocking High Bookcases!
    const blockOrient: 'X' | 'Z' =
      fbm2D(Math.floor(gx / 7) * 0.45, Math.floor(gz / 7) * 0.45, this.seed + 313, 2) > 0.5
        ? 'Z'
        : 'X';

    if (zone === 'enclosed_portals') {
      // PHOTO 4: Dense claustrophobic well-walls piercing straight up to the ceiling, blocking distant horizon!
      const isPortalWallZ = Math.abs(gz) % 14 === 0;
      const isPortalWallX = Math.abs(gx) % 14 === 0;
      if (isPortalWallZ || isPortalWallX) {
        return {
          occupied: true,
          topY: UPPER_VOID_TOP_Y,
          orientation: isPortalWallZ ? 'X' : 'Z',
          widePlatform: false,
          pierceCeiling: true,
          ceilingBottomY: null,
          hasOpenLatticeTruss: false,
          hasFluorescentTube: false,
          isBeaconPeak: false,
          beaconAlwaysLit: false,
          isDeepTerrace: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }

      // Stepped high shelves inside the courtyard wells (78% dense!)
      const occupied = detailHash > 0.22;
      const wallStep = detailHash > 0.68 ? 3.2 + (detailHash - 0.68) * 18.0 : (detailHash - 0.35) * 1.4;
      return {
        occupied,
        topY: baseY + wallStep,
        orientation: blockOrient,
        widePlatform: detailHash > 0.54 && detailHash <= 0.68,
        pierceCeiling: detailHash > 0.93,
        ceilingBottomY: ceilBottomY,
        hasOpenLatticeTruss: false,
        hasFluorescentTube: false,
        isBeaconPeak: false,
        beaconAlwaysLit: false,
        isDeepTerrace: false,
        zoneId: zone,
        seamIntensity: seam,
      };
    }

    if (zone === 'lattice_canopy') {
      // PHOTO 2: Long parallel Z-avenues, double-wide book-lined decks, and monolithic vertical walls slicing through the lattice!
      const isTowerBlade = Math.abs(gx) % 9 === 4 && Math.abs(gz) % 11 < 8;
      if (isTowerBlade) {
        return {
          occupied: true,
          topY: UPPER_VOID_TOP_Y,
          orientation: 'Z',
          widePlatform: false,
          pierceCeiling: true,
          ceilingBottomY: null,
          hasOpenLatticeTruss: true,
          hasFluorescentTube: false,
          isBeaconPeak: false,
          beaconAlwaysLit: false,
          isDeepTerrace: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }

      // Long continuous Z-running shelves (82% occupied -> long straight corridors with 1m slot chasms!)
      const breakCut = Math.abs(gz) % 13 === 0 && detailHash < 0.65;
      return {
        occupied: !breakCut && detailHash > 0.14,
        topY: baseY + (Math.abs(gx) % 4 === 0 ? 0.35 : 0.0),
        orientation: 'Z',
        widePlatform: Math.abs(gx) % 5 === 2 && !breakCut,
        pierceCeiling: false,
        ceilingBottomY: ceilBottomY,
        hasOpenLatticeTruss: true,
        hasFluorescentTube: false,
        isBeaconPeak: false,
        beaconAlwaysLit: false,
        isDeepTerrace: false,
        zoneId: zone,
        seamIntensity: seam,
      };
    }

    if (zone === 'vertigo_canyon') {
      // PHOTO 3: Colossal 30m+ narrow canyon walls on either side of deep winding gorges!
      const canyonWave = Math.sin(gz * 0.09 + (this.seed % 17)) * 3.5;
      const localCanyonDist = Math.abs(((gx - canyonWave + 4000) % 10) - 5);

      if (localCanyonDist >= 3.1) {
        // Towering skyscraper canyon wall blocking distant sightlines!
        const wallH = baseY + 14.0 + detailHash * 16.0;
        const pierces = detailHash > 0.45;
        return {
          occupied: true,
          topY: pierces ? UPPER_VOID_TOP_Y : wallH,
          orientation: 'Z',
          widePlatform: true,
          pierceCeiling: pierces,
          ceilingBottomY: pierces ? null : ceilBottomY,
          hasOpenLatticeTruss: false,
          hasFluorescentTube: false,
          isBeaconPeak: false,
          beaconAlwaysLit: false,
          isDeepTerrace: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }

      // Inside the narrow gorge: long continuous stepping ribbons over pitch-black abyss!
      const isRibbon = Math.abs(localCanyonDist - 1.1) < 0.75;
      return {
        occupied: isRibbon && detailHash > 0.10,
        topY: baseY + Math.sin(gz * 0.18 + gx * 0.4) * 0.65,
        orientation: 'Z',
        widePlatform: false,
        pierceCeiling: false,
        ceilingBottomY: ceilBottomY,
        hasOpenLatticeTruss: false,
        hasFluorescentTube: false,
        isBeaconPeak: false,
        beaconAlwaysLit: false,
        isDeepTerrace: false,
        zoneId: zone,
        seamIntensity: seam,
      };
    }

    // PHOTO 5 ('fluorescent_void') & default:
    // Dense labyrinth of U-turns, cross-corridors, double-wide platforms, & scattered tall monolith towers!
    const mazeCell = ((Math.abs(gx * 3 + gz * 5) % 7) !== 0) && detailHash > 0.20;
    const isTallDarkTower = detailHash > 0.89;
    return {
      occupied: mazeCell,
      topY: isTallDarkTower ? baseY + 6.5 + detailHash * 8.0 : baseY + (detailHash - 0.5) * 0.45,
      orientation: blockOrient,
      widePlatform: !isTallDarkTower && detailHash > 0.56 && detailHash < 0.78,
      pierceCeiling: detailHash > 0.965,
      ceilingBottomY: ceilBottomY,
      hasOpenLatticeTruss: false,
      hasFluorescentTube,
      isBeaconPeak: false,
      beaconAlwaysLit: false,
      isDeepTerrace: false,
      zoneId: zone,
      seamIntensity: seam,
    };
  }

  /**
   * Computes non-flat 3D hanging ceiling elevation for each cell:
   *  - Undulating stepped coffers in Zone I & II
   *  - Open sky shafts in Zone III (crossed by multi-tier lattice trusses)
   *  - High staggered canyon overhangs in Zone IV
   *  - Low oppressive inverted bookcase blocks (+6.2m..+13.5m) in Zone V (Photo 5!)
   */
  private computeVariableCeilingY(
    gx: number,
    gz: number,
    zone: ZoneId,
    seamIntensity: number
  ): number | null {
    const macroNoise = fbm2D(gx * 0.08, gz * 0.08, this.seed + 7717, 3);
    const cellStep = hash2i(Math.floor(gx / 2), Math.floor(gz / 2), this.seed + 7753);

    // Reality seam glitch: jagged ceiling height steps right where two zones stitch together!
    const seamJagged = seamIntensity > 0.3 ? (cellStep - 0.5) * 5.2 * seamIntensity : 0;

    if (zone === 'lattice_canopy') {
      // Photo 2: Mostly open to the pale white sky above multi-tier lattice beams, with occasional hanging shelf ribs
      if (cellStep < 0.72) return null;
      return 12.5 + cellStep * 5.5 + seamJagged;
    }

    if (zone === 'fluorescent_void') {
      // Photo 5: Pitch-black void at top with staggered hanging 3D bookcase islands & corridors!
      if (macroNoise < 0.28) return null; // Open gap into pitch-black upper void!
      return clamp(6.4 + macroNoise * 5.8 + (cellStep - 0.5) * 2.6 + seamJagged, 5.6, 15.0);
    }

    if (zone === 'vertigo_canyon') {
      // Photo 3: High staggered overhangs & light-slits far overhead
      if (macroNoise > 0.62) return null;
      return 14.5 + macroNoise * 12.0 + cellStep * 3.5 + seamJagged;
    }

    if (zone === 'enclosed_portals') {
      // Photo 4: Stepped dark wooden ceiling bays with occasional misty light wells
      if (macroNoise > 0.82 && cellStep > 0.7) return null;
      return 8.6 + macroNoise * 5.2 + Math.floor(cellStep * 3) * 0.95 + seamJagged;
    }

    // Zone I: Non-flat stepped coffered ceiling around +9.8m..+13.2m
    return 9.8 + macroNoise * 2.6 + Math.floor(cellStep * 3) * 0.55;
  }

  /**
   * Generates long continuous walkable bookcase avenues (25m..55m) meeting at wide + / T crossroads,
   * punctuated by deliberate parkour chasm breaks (~50% walking exploration / ~50% rhythmic jumping)!
   */
  private evaluateWalkableRidgeNetwork(
    gx: number,
    gz: number
  ): {
    onRidge: boolean;
    axis: 'X' | 'Z';
    isWideHub: boolean;
    isHubCenter: boolean;
    isIntentionalJumpGap: boolean;
  } {
    const forwardSteps = -gz;

    // Z-Avenues spaced every 14 cells (~26.6m), gently curving
    const zBand = Math.round(gx / 14);
    const zWave =
      Math.sin(gz * 0.055 + zBand * 1.7 + (this.seed % 13)) * 1.9 +
      Math.cos(gz * 0.028 - zBand * 0.9) * 1.1;
    const targetGx =
      zBand === 0 && forwardSteps < 28
        ? smoothRange(18, 28, forwardSteps) * zWave
        : zBand * 14 + zWave;

    const distZAxis = Math.abs(gx - targetGx);

    // X-Cross-Avenues spaced every 15 cells (~28.5m)
    const xBand = Math.round((gz + 18) / 15);
    const xWave =
      Math.sin(gx * 0.052 + xBand * 2.1) * 1.8 +
      Math.cos(gx * 0.026 + xBand) * 1.0;
    const targetGz = -18 + xBand * 15 + xWave;

    const distXAxis = Math.abs(gz - targetGz);

    const onZAvenue = distZAxis <= 0.82;
    const onXAvenue = distXAxis <= 0.82;

    // Wide 3x3 / 2x3 Merged Bookcase Platform Hubs right where X and Z avenues intersect!
    if (distZAxis <= 1.45 && distXAxis <= 1.45) {
      return {
        onRidge: true,
        axis: 'Z',
        isWideHub: true,
        isHubCenter: distZAxis < 0.55 && distXAxis < 0.55,
        isIntentionalJumpGap: false,
      };
    }

    // Periodic double-wide (2-shelf merged) rest decks along avenues!
    const wideAlongZ = distZAxis <= 1.35 && Math.abs(gz % 11) <= 2;
    const wideAlongX = distXAxis <= 1.35 && Math.abs(gx % 11) <= 2;

    if (onZAvenue || wideAlongZ) {
      // Deliberate 1-cell jump gap only every ~9..11 cells (~18-20m of continuous walking between jumps!)
      const h = hash2i(zBand, gz, this.seed + 557);
      const jumpGap =
        !wideAlongZ &&
        forwardSteps > 22 &&
        Math.abs(gz) % 9 === 4 &&
        h < 0.62;
      return {
        onRidge: true,
        axis: 'Z',
        isWideHub: wideAlongZ,
        isHubCenter: false,
        isIntentionalJumpGap: jumpGap,
      };
    }

    if (onXAvenue || wideAlongX) {
      const h = hash2i(gx, xBand, this.seed + 571);
      const jumpGap = !wideAlongX && Math.abs(gx) % 9 === 4 && h < 0.62;
      return {
        onRidge: true,
        axis: 'X',
        isWideHub: wideAlongX,
        isHubCenter: false,
        isIntentionalJumpGap: jumpGap,
      };
    }

    return {
      onRidge: false,
      axis: 'Z',
      isWideHub: false,
      isHubCenter: false,
      isIntentionalJumpGap: false,
    };
  }

  private sampleMacroElevation(gx: number, gz: number, distFromEntrance: number): number {
    const deepDrop =
      smoothRange(14, 52, distFromEntrance) * -7.4 +
      smoothRange(160, 460, distFromEntrance) * -6.5;
    const wave = (fbm2D(gx * 0.032, gz * 0.032, this.seed + 509, 3) - 0.5) * 5.2;
    return clamp(deepDrop + wave, -22.0, 2.5);
  }

  /**
   * Main per-frame world streaming + liminal anomalies & behind-the-back reality shifts!
   */
  public update(playerPos: THREE.Vector3, camForward: THREE.Vector3, camRight: THREE.Vector3, dt: number, time: number): void {
    const centerCx = Math.floor(playerPos.x / CHUNK_SIZE);
    const centerCz = Math.floor((playerPos.z - FIRST_ROW_Z) / CHUNK_SIZE);

    // 1. Stream Near Detailed Chunks
    const neededNear = new Set<string>();
    const missingCoords: Array<{ cx: number; cz: number; d2: number }> = [];

    for (let dz = -this.nearRadius; dz <= this.nearRadius; dz++) {
      for (let dx = -this.nearRadius; dx <= this.nearRadius; dx++) {
        if (dx * dx + dz * dz > (this.nearRadius + 0.5) * (this.nearRadius + 0.5)) continue;
        const cx = centerCx + dx;
        const cz = centerCz + dz;
        const key = `${cx},${cz}`;
        neededNear.add(key);
        if (!this.nearChunks.has(key)) {
          missingCoords.push({ cx, cz, d2: dx * dx + dz * dz });
        }
      }
    }

    for (const [key, chunk] of this.nearChunks.entries()) {
      if (!neededNear.has(key)) {
        this.removeNearChunk(chunk);
        this.nearChunks.delete(key);
      }
    }

    missingCoords.sort((a, b) => a.d2 - b.d2);
    const maxBuild = this.nearChunks.size < 8 ? 32 : 2;
    for (let i = 0; i < Math.min(maxBuild, missingCoords.length); i++) {
      const { cx, cz } = missingCoords[i];
      const chunk = this.buildNearChunk(cx, cz);
      this.nearChunks.set(chunk.key, chunk);
    }

    // 2. Stream Far Horizon SuperChunks
    const superCx = Math.floor(playerPos.x / SUPER_SIZE);
    const superCz = Math.floor((playerPos.z - FIRST_ROW_Z) / SUPER_SIZE);
    const neededSuper = new Set<string>();
    const missingSuper: Array<{ scx: number; scz: number; d2: number }> = [];

    for (let dz = -this.farRadius; dz <= this.farRadius; dz++) {
      for (let dx = -this.farRadius; dx <= this.farRadius; dx++) {
        const d2 = dx * dx + dz * dz;
        if (d2 > (this.farRadius + 0.35) * (this.farRadius + 0.35)) continue;
        const scx = superCx + dx;
        const scz = superCz + dz;
        const key = `${scx},${scz}`;
        neededSuper.add(key);
        if (!this.farSuperChunks.has(key)) {
          missingSuper.push({ scx, scz, d2 });
        }
      }
    }

    for (const [key, grp] of this.farSuperChunks.entries()) {
      if (!neededSuper.has(key)) {
        this.disposeGroupInstanced(grp);
        this.scene.remove(grp);
        this.farSuperChunks.delete(key);
      } else {
        const parts = key.split(',');
        const fcx = (Number(parts[0]) + 0.5) * SUPER_SIZE;
        const fcz = FIRST_ROW_Z + (Number(parts[1]) + 0.5) * SUPER_SIZE;
        const distCenter = Math.hypot(fcx - playerPos.x, fcz - playerPos.z);
        grp.visible = distCenter > this.nearRadius * CHUNK_SIZE - SUPER_SIZE * 0.65;
      }
    }

    missingSuper.sort((a, b) => a.d2 - b.d2);
    const maxSuper = this.farSuperChunks.size < 6 ? 20 : 2;
    for (let i = 0; i < Math.min(maxSuper, missingSuper.length); i++) {
      const { scx, scz } = missingSuper[i];
      const key = `${scx},${scz}`;
      this.farSuperChunks.set(key, this.buildFarSuperChunk(scx, scz));
    }

    // 3. Update Dynamic Lights, Flickering Plafonds, Whispering Shelves & Behind-Your-Back Reality Shifts!
    this.updateLightsAndAnomalies(playerPos, camForward, camRight, dt, time);
  }

  public preloadAround(pos: THREE.Vector3): void {
    const fwd = new THREE.Vector3(0, 0, -1);
    const right = new THREE.Vector3(1, 0, 0);
    for (let pass = 0; pass < 25; pass++) {
      this.update(pos, fwd, right, 0.016, 0);
    }
  }

  public resetWithNewSeed(newSeed: number): void {
    this.seed = newSeed;
    this.kindledBeaconIds.clear();
    this.setCeilingBreakthroughHole(false);

    for (const chunk of this.nearChunks.values()) {
      this.removeNearChunk(chunk);
    }
    this.nearChunks.clear();

    for (const grp of this.farSuperChunks.values()) {
      this.disposeGroupInstanced(grp);
      this.scene.remove(grp);
    }
    this.farSuperChunks.clear();
    this.spatialGrid.clear();
    this.registerInitialColliders();
  }

  private buildNearChunk(cx: number, cz: number): NearChunkData {
    const key = `${cx},${cz}`;
    const group = new THREE.Group();
    const colliders: AABBCollider[] = [];
    const beacons: InteractiveBeacon[] = [];
    const flickers: FlickeringFixture[] = [];
    const mutables: MutableRealityProp[] = [];
    const whispers: WhisperNode[] = [];

    const startGx = cx * CHUNK_CELLS;
    const startGz = cz * CHUNK_CELLS;

    const grid: CellSample[][] = [];
    const consumed: boolean[][] = [];
    const ceilConsumed: boolean[][] = [];

    for (let lz = 0; lz < CHUNK_CELLS; lz++) {
      grid[lz] = [];
      consumed[lz] = [];
      ceilConsumed[lz] = [];
      for (let lx = 0; lx < CHUNK_CELLS; lx++) {
        grid[lz][lx] = this.evaluateGridCell(startGx + lx, startGz + lz);
        consumed[lz][lx] = false;
        ceilConsumed[lz][lx] = false;
      }
    }

    const segments: LowerSegment[] = [];
    const ceilingBlocks: CeilingBlock[] = [];
    const marbleCells: Array<{ wx: number; wz: number; topY: number }> = [];
    let hasAnyLatticeTruss = false;

    // 1. Extract & Merge Lower Walkable / Towering Bookcase Segments
    for (let lz = 0; lz < CHUNK_CELLS; lz++) {
      for (let lx = 0; lx < CHUNK_CELLS; lx++) {
        const c = grid[lz][lx];
        if (c.hasOpenLatticeTruss) hasAnyLatticeTruss = true;

        // Merge 3D Hanging Ceiling Blocks along X (up to 3 cells) when bottom heights match!
        if (!ceilConsumed[lz][lx] && c.ceilingBottomY !== null) {
          let cRun = 1;
          while (lx + cRun < CHUNK_CELLS && cRun < 3) {
            const nc = grid[lz][lx + cRun];
            if (
              !ceilConsumed[lz][lx + cRun] &&
              nc.ceilingBottomY !== null &&
              Math.abs(nc.ceilingBottomY - c.ceilingBottomY) < 0.12 &&
              !nc.hasFluorescentTube &&
              !c.hasFluorescentTube
            ) {
              ceilConsumed[lz][lx + cRun] = true;
              cRun++;
            } else {
              break;
            }
          }
          ceilConsumed[lz][lx] = true;
          const gx0 = startGx + lx;
          const gz0 = startGz + lz;
          const wx0 = gx0 * GRID_PITCH + ((cRun - 1) * GRID_PITCH) * 0.5;
          const wz0 = FIRST_ROW_Z + gz0 * GRID_PITCH;
          ceilingBlocks.push({
            cx: wx0,
            cz: wz0,
            // Slight 0.25m gaps between some ceiling modules in Zone V, flush in others!
            sx:
              c.zoneId === 'fluorescent_void'
                ? (cRun - 1) * GRID_PITCH + SHELF_WIDTH * 1.15
                : cRun * GRID_PITCH + 0.04,
            sz: c.zoneId === 'fluorescent_void' ? GRID_PITCH * 0.92 : GRID_PITCH + 0.04,
            bottomY: c.ceilingBottomY,
            hasFluorescent: c.hasFluorescentTube,
            orientation: gx0 % 2 === 0 ? 'Z' : 'X',
          });
        }

        if (consumed[lz][lx] || !c.occupied) continue;

        const gx = startGx + lx;
        const gz = startGz + lz;
        const wx = gx * GRID_PITCH;
        const wz = FIRST_ROW_Z + gz * GRID_PITCH;

        if (c.isBeaconPeak) {
          const bId = `beacon_${gx}_${gz}`;
          const isLit = c.beaconAlwaysLit || this.kindledBeaconIds.has(bId);
          const fragIdx = Math.floor(hash2i(gx, gz, this.seed + 881) * DREAM_FRAGMENTS.length);
          beacons.push(
            this.createBeaconObject(
              bId,
              new THREE.Vector3(wx, c.topY, wz),
              isLit,
              fragIdx,
              group,
              c.beaconAlwaysLit
            )
          );
        }

        if (c.isDeepTerrace) {
          consumed[lz][lx] = true;
          marbleCells.push({ wx, wz, topY: c.topY });
          continue;
        }

        // Cross-width: 0.90m for standard 1.00m-gap shelves, or 1.92m when fused into a wide 2x/3x platform!
        const crossWidth = c.widePlatform ? GRID_PITCH + 0.03 : SHELF_WIDTH;
        let runLen = 1;

        if (c.orientation === 'X') {
          while (lx + runLen < CHUNK_CELLS && runLen < 6) {
            const next = grid[lz][lx + runLen];
            if (
              !consumed[lz][lx + runLen] &&
              next.occupied &&
              !next.isDeepTerrace &&
              next.orientation === 'X' &&
              next.widePlatform === c.widePlatform &&
              next.pierceCeiling === c.pierceCeiling &&
              Math.abs(next.topY - c.topY) < 0.09
            ) {
              if (next.isBeaconPeak) {
                const bgx = gx + runLen;
                const bId = `beacon_${bgx}_${gz}`;
                const isLit = next.beaconAlwaysLit || this.kindledBeaconIds.has(bId);
                const fragIdx = Math.floor(hash2i(bgx, gz, this.seed + 881) * DREAM_FRAGMENTS.length);
                beacons.push(
                  this.createBeaconObject(
                    bId,
                    new THREE.Vector3(bgx * GRID_PITCH, next.topY, wz),
                    isLit,
                    fragIdx,
                    group,
                    next.beaconAlwaysLit
                  )
                );
              }
              consumed[lz][lx + runLen] = true;
              runLen++;
            } else {
              break;
            }
          }
          consumed[lz][lx] = true;
          // Continuous avenues fuse along their length when neighbor cell is also occupied!
          const nextCellAlong = this.evaluateGridCell(gx + runLen, gz);
          const prevCellAlong = this.evaluateGridCell(gx - 1, gz);
          const padStart = prevCellAlong.occupied && Math.abs(prevCellAlong.topY - c.topY) < 0.32 ? CHASM_GAP * 0.51 : 0;
          const padEnd = nextCellAlong.occupied && Math.abs(nextCellAlong.topY - c.topY) < 0.32 ? CHASM_GAP * 0.51 : 0;

          const baseSpan = (runLen - 1) * GRID_PITCH + SHELF_WIDTH;
          const totalLen = baseSpan + padStart + padEnd;
          const segCx = wx + ((runLen - 1) * GRID_PITCH) * 0.5 + (padEnd - padStart) * 0.5;

          segments.push({
            cx: segCx,
            cz: wz,
            sx: totalLen,
            sz: crossWidth,
            topY: c.topY,
            pierceCeiling: c.pierceCeiling,
            orientation: 'X',
            seamIntensity: c.seamIntensity,
          });
        } else {
          while (lz + runLen < CHUNK_CELLS && runLen < 6) {
            const next = grid[lz + runLen][lx];
            if (
              !consumed[lz + runLen][lx] &&
              next.occupied &&
              !next.isDeepTerrace &&
              next.orientation === 'Z' &&
              next.widePlatform === c.widePlatform &&
              next.pierceCeiling === c.pierceCeiling &&
              Math.abs(next.topY - c.topY) < 0.09
            ) {
              if (next.isBeaconPeak) {
                const bgz = gz + runLen;
                const bId = `beacon_${gx}_${bgz}`;
                const isLit = next.beaconAlwaysLit || this.kindledBeaconIds.has(bId);
                const fragIdx = Math.floor(hash2i(gx, bgz, this.seed + 881) * DREAM_FRAGMENTS.length);
                beacons.push(
                  this.createBeaconObject(
                    bId,
                    new THREE.Vector3(wx, next.topY, FIRST_ROW_Z + bgz * GRID_PITCH),
                    isLit,
                    fragIdx,
                    group,
                    next.beaconAlwaysLit
                  )
                );
              }
              consumed[lz + runLen][lx] = true;
              runLen++;
            } else {
              break;
            }
          }
          consumed[lz][lx] = true;
          const nextCellAlong = this.evaluateGridCell(gx, gz + runLen);
          const prevCellAlong = this.evaluateGridCell(gx, gz - 1);
          const padStart = prevCellAlong.occupied && Math.abs(prevCellAlong.topY - c.topY) < 0.32 ? CHASM_GAP * 0.51 : 0;
          const padEnd = nextCellAlong.occupied && Math.abs(nextCellAlong.topY - c.topY) < 0.32 ? CHASM_GAP * 0.51 : 0;

          const baseSpan = (runLen - 1) * GRID_PITCH + SHELF_WIDTH;
          const totalLen = baseSpan + padStart + padEnd;
          const segCz = wz + ((runLen - 1) * GRID_PITCH) * 0.5 + (padEnd - padStart) * 0.5;

          segments.push({
            cx: wx,
            cz: segCz,
            sx: crossWidth,
            sz: totalLen,
            topY: c.topY,
            pierceCeiling: c.pierceCeiling,
            orientation: 'Z',
            seamIntensity: c.seamIntensity,
          });
        }
      }
    }

    const dummy = new THREE.Object3D();

    // 2. Build Lower & Ceiling-Piercing Bookcases + Liminal Glitch-Shifted Sections + Dense Book-Curb Stacks!
    if (segments.length > 0) {
      const bodyMesh = new THREE.InstancedMesh(
        this.topAlignedBoxGeo,
        this.bookcaseMat,
        segments.length
      );
      const walkableSegs = segments.filter((s) => !s.pierceCeiling);
      const crownMesh =
        walkableSegs.length > 0
          ? new THREE.InstancedMesh(this.topAlignedBoxGeo, this.woodMat, walkableSegs.length)
          : null;
      const pilasterMesh = new THREE.InstancedMesh(
        this.topAlignedBoxGeo,
        this.woodMat,
        segments.length * 2
      );

      // Liminal Oddity #1: Shifted / Canted Glitch-Sections jutting out of shelves (especially along Zone Seams!)
      const glitchBlocks: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; rotY: number; rotZ: number }> = [];

      let crownIdx = 0;
      let pilIdx = 0;

      segments.forEach((seg, idx) => {
        const bodyTop = seg.pierceCeiling ? UPPER_VOID_TOP_Y : seg.topY - 0.13;
        const bodyH = seg.pierceCeiling ? ABYSS_SHELF_HEIGHT + UPPER_VOID_TOP_Y : ABYSS_SHELF_HEIGHT;

        dummy.position.set(seg.cx, bodyTop, seg.cz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(
          Math.max(0.4, seg.sx - 0.06),
          bodyH,
          Math.max(0.4, seg.sz - 0.06)
        );
        dummy.updateMatrix();
        bodyMesh.setMatrixAt(idx, dummy.matrix);

        if (!seg.pierceCeiling && crownMesh) {
          dummy.position.set(seg.cx, seg.topY, seg.cz);
          dummy.scale.set(seg.sx, 0.16, seg.sz);
          dummy.updateMatrix();
          crownMesh.setMatrixAt(crownIdx++, dummy.matrix);
        }

        const pilH = seg.pierceCeiling ? 56.0 : 32.0;
        const pilTop = seg.pierceCeiling ? 28.0 : seg.topY - 0.02;
        if (seg.orientation === 'X') {
          const endOffset = seg.sx * 0.5 - 0.055;
          dummy.position.set(seg.cx - endOffset, pilTop, seg.cz);
          dummy.scale.set(0.11, pilH, seg.sz - 0.02);
          dummy.updateMatrix();
          pilasterMesh.setMatrixAt(pilIdx++, dummy.matrix);

          dummy.position.set(seg.cx + endOffset, pilTop, seg.cz);
          dummy.updateMatrix();
          pilasterMesh.setMatrixAt(pilIdx++, dummy.matrix);
        } else {
          const endOffset = seg.sz * 0.5 - 0.055;
          dummy.position.set(seg.cx, pilTop, seg.cz - endOffset);
          dummy.scale.set(seg.sx - 0.02, pilH, 0.11);
          dummy.updateMatrix();
          pilasterMesh.setMatrixAt(pilIdx++, dummy.matrix);

          dummy.position.set(seg.cx, pilTop, seg.cz + endOffset);
          dummy.updateMatrix();
          pilasterMesh.setMatrixAt(pilIdx++, dummy.matrix);
        }

        // Spawn Shifted / Displaced Shelf Anomaly ("сдвинутые секции на полках / баги склейки")!
        const gHash = hash2i(Math.round(seg.cx * 7), Math.round(seg.cz * 7), this.seed + 3319);
        const glitchProb = seg.seamIntensity > 0.25 ? 0.34 : 0.055;
        if (gHash < glitchProb) {
          const shiftOut = (gHash < glitchProb * 0.5 ? -1 : 1) * (0.28 + (gHash * 13 % 1) * 0.24);
          const gy = seg.pierceCeiling ? 1.5 + (gHash * 29 % 9) : seg.topY - 1.1 - (gHash * 17 % 3.2);
          glitchBlocks.push({
            x: seg.cx + (seg.orientation === 'Z' ? shiftOut : 0),
            y: gy,
            z: seg.cz + (seg.orientation === 'X' ? shiftOut : 0),
            sx: seg.orientation === 'X' ? Math.min(seg.sx * 0.65, 2.2) : 0.92,
            sy: 1.85,
            sz: seg.orientation === 'Z' ? Math.min(seg.sz * 0.65, 2.2) : 0.92,
            rotY: seg.seamIntensity > 0.3 ? (gHash - 0.15) * 0.28 : (gHash - 0.03) * 0.12,
            rotZ: seg.seamIntensity > 0.3 ? (gHash - 0.15) * 0.14 : 0,
          });

          // Rare shifted anomaly shelves harbor a localized Whispering Shelf acoustic anomaly!
          if (whispers.length < 1 && gHash < glitchProb * 0.12) {
            whispers.push({
              pos: new THREE.Vector3(seg.cx, seg.pierceCeiling ? 0 : seg.topY + 1.2, seg.cz),
              cooldown: 8.0 + Math.random() * 14.0,
            });
          }
        }

        const col: AABBCollider = {
          minX: seg.cx - seg.sx * 0.5,
          maxX: seg.cx + seg.sx * 0.5,
          minY: seg.topY - 90.0,
          maxY: seg.pierceCeiling ? UPPER_VOID_TOP_Y : seg.topY,
          minZ: seg.cz - seg.sz * 0.5,
          maxZ: seg.cz + seg.sz * 0.5,
          surface: 'wood',
          climbable: !seg.pierceCeiling,
        };
        colliders.push(col);
        this.insertColliderIntoGrid(col);
      });

      bodyMesh.instanceMatrix.needsUpdate = true;
      bodyMesh.frustumCulled = false;
      group.add(bodyMesh);

      if (crownMesh) {
        crownMesh.instanceMatrix.needsUpdate = true;
        crownMesh.frustumCulled = false;
        group.add(crownMesh);
      }

      pilasterMesh.instanceMatrix.needsUpdate = true;
      pilasterMesh.frustumCulled = false;
      group.add(pilasterMesh);

      // Render Shifted / Canted Glitch Shelf Sections
      if (glitchBlocks.length > 0) {
        const gMesh = new THREE.InstancedMesh(
          this.topAlignedBoxGeo,
          this.bookcaseMat,
          glitchBlocks.length
        );
        glitchBlocks.forEach((gb, gi) => {
          dummy.position.set(gb.x, gb.y, gb.z);
          dummy.rotation.set(0, gb.rotY, gb.rotZ);
          dummy.scale.set(gb.sx, gb.sy, gb.sz);
          dummy.updateMatrix();
          gMesh.setMatrixAt(gi, dummy.matrix);
        });
        dummy.rotation.set(0, 0, 0);
        gMesh.instanceMatrix.needsUpdate = true;
        gMesh.frustumCulled = false;
        group.add(gMesh);
      }

      // Rich 3D Book-Curb Rows & Stacks on Walkable Bookcase Tops (matching Photos 2, 3, 4 & 5!)
      this.buildCrownBookDetailsAndMutables(walkableSegs, group, mutables);
    }

    // 3. Build Variable-Height 3D Hanging Ceiling Bookcases & Fluorescent Light Tubes!
    if (ceilingBlocks.length > 0) {
      const ceilInst = new THREE.InstancedMesh(
        this.bottomAlignedBoxGeo,
        this.ceilingMat,
        ceilingBlocks.length
      );
      ceilingBlocks.forEach((cb, idx) => {
        const blockH = Math.max(4.0, UPPER_VOID_TOP_Y - cb.bottomY);
        dummy.position.set(cb.cx, cb.bottomY, cb.cz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(cb.sx, blockH, cb.sz);
        dummy.updateMatrix();
        ceilInst.setMatrixAt(idx, dummy.matrix);

        // Register overhead AABB collider for low ceiling blocks & portal lintels (< +15m)
        if (cb.bottomY < 15.0) {
          const cCol: AABBCollider = {
            minX: cb.cx - cb.sx * 0.5,
            maxX: cb.cx + cb.sx * 0.5,
            minY: cb.bottomY,
            maxY: cb.bottomY + blockH,
            minZ: cb.cz - cb.sz * 0.5,
            maxZ: cb.cz + cb.sz * 0.5,
            surface: 'wood',
            climbable: false,
          };
          colliders.push(cCol);
          this.insertColliderIntoGrid(cCol);
        }

        // Linear Fluorescent Tube Fixtures under ceiling blocks (Photo 5 & Zone Seams!)
        if (cb.hasFluorescent) {
          const fHash = hash2i(Math.round(cb.cx * 3), Math.round(cb.cz * 3), this.seed + 8101);
          const isBrokenFlicker = fHash < 0.34; // ~1/3 of fluorescent tubes stutter & buzz ominously!

          const housing = new THREE.Mesh(
            new THREE.BoxGeometry(0.18, 0.05, 1.55),
            this.bronzeMat
          );
          housing.position.set(cb.cx, cb.bottomY - 0.025, cb.cz);
          if (cb.orientation === 'X') housing.rotation.y = Math.PI * 0.5;
          group.add(housing);

          const tubeMat = isBrokenFlicker
            ? new THREE.MeshBasicMaterial({ color: 0xdcf2ff })
            : this.tubeSteadyMat;
          const tube = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.035, 1.46), tubeMat);
          tube.position.set(cb.cx, cb.bottomY - 0.055, cb.cz);
          if (cb.orientation === 'X') tube.rotation.y = Math.PI * 0.5;
          group.add(tube);

          const halo = new THREE.Sprite(
            new THREE.SpriteMaterial({
              map: this.textures.glowSprite,
              color: 0xc2ebff,
              blending: THREE.AdditiveBlending,
              transparent: true,
              opacity: 0.58,
              depthWrite: false,
            })
          );
          halo.position.set(cb.cx, cb.bottomY - 0.14, cb.cz);
          halo.scale.set(3.4, 2.2, 1.0);
          group.add(halo);

          flickers.push({
            pos: new THREE.Vector3(cb.cx, cb.bottomY - 0.25, cb.cz),
            tubeMesh: tube,
            halo,
            phase: fHash * 40.0,
            brokenSeverity: isBrokenFlicker ? 0.55 + fHash * 1.2 : 0.0,
            currentBrightness: 1.0,
            isCoolTube: true,
          });
        }
      });

      ceilInst.instanceMatrix.needsUpdate = true;
      ceilInst.frustumCulled = false;
      group.add(ceilInst);
    }

    // 4. Build Multi-Tier Open Timber & Book Lattice Canopy for Zone III (Photo 2!)
    if (hasAnyLatticeTruss) {
      this.buildLatticeCanopyTrusses(startGx, startGz, group);
    }

    // 5. Build Sunken Marble Reading Islands
    if (marbleCells.length > 0) {
      const mMesh = new THREE.InstancedMesh(
        this.topAlignedBoxGeo,
        this.marbleOpaqueMat,
        marbleCells.length
      );
      marbleCells.forEach((mc, idx) => {
        dummy.position.set(mc.wx, mc.topY, mc.wz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(GRID_PITCH + 0.02, ABYSS_SHELF_HEIGHT, GRID_PITCH + 0.02);
        dummy.updateMatrix();
        mMesh.setMatrixAt(idx, dummy.matrix);

        const col: AABBCollider = {
          minX: mc.wx - GRID_PITCH * 0.51,
          maxX: mc.wx + GRID_PITCH * 0.51,
          minY: mc.topY - 60.0,
          maxY: mc.topY,
          minZ: mc.wz - GRID_PITCH * 0.51,
          maxZ: mc.wz + GRID_PITCH * 0.51,
          surface: 'marble',
          climbable: true,
        };
        colliders.push(col);
        this.insertColliderIntoGrid(col);
      });
      mMesh.instanceMatrix.needsUpdate = true;
      mMesh.frustumCulled = false;
      group.add(mMesh);
    }

    this.scene.add(group);
    return { key, cx, cz, group, colliders, beacons, flickers, mutables, whispers };
  }

  /**
   * Populates realistic curb-rows & stacks of 3D books along bookcase tops (like Photos 2, 3, 4 & 5!)
   * AND creates subtle "Behind-Your-Back" Mutable Book Totems that shift when you look away!
   */
  private buildCrownBookDetailsAndMutables(
    walkableSegs: LowerSegment[],
    group: THREE.Group,
    mutables: MutableRealityProp[]
  ): void {
    const propTomes: Array<{
      x: number;
      y: number;
      z: number;
      sx: number;
      sy: number;
      sz: number;
      rotY: number;
      r: number;
      g: number;
      b: number;
    }> = [];

    const palette: Array<[number, number, number]> = [
      [0.64, 0.60, 0.53], // Parchment ivory
      [0.16, 0.18, 0.20], // Charcoal
      [0.34, 0.20, 0.17], // Oxblood
      [0.21, 0.27, 0.32], // Slate blue
      [0.26, 0.29, 0.22], // Dusty olive
      [0.44, 0.36, 0.26], // Tan leather
    ];

    for (let i = 0; i < walkableSegs.length; i++) {
      const seg = walkableSegs[i];
      const h = hash2i(Math.round(seg.cx * 10), Math.round(seg.cz * 10), this.seed + 719);

      // Place curb-lined books along outer edges of 55% of segments (leaving center path clear!)
      if (h < 0.58) {
        const count = Math.min(7, 2 + Math.floor(h * 10));
        const edgeSide = h < 0.29 ? -1 : 1;
        for (let k = 0; k < count; k++) {
          const subH = hash2i(i * 13 + k, Math.round(seg.cz * 5), this.seed + 733);
          const alongFrac = (k / Math.max(1, count - 1) - 0.5) * 0.78;
          const bx =
            seg.orientation === 'X'
              ? seg.cx + alongFrac * seg.sx
              : seg.cx + edgeSide * (seg.sx * 0.5 - 0.16);
          const bz =
            seg.orientation === 'Z'
              ? seg.cz + alongFrac * seg.sz
              : seg.cz + edgeSide * (seg.sz * 0.5 - 0.16);

          const stackN = subH > 0.68 ? 3 : subH > 0.35 ? 2 : 1;
          for (let st = 0; st < stackN; st++) {
            const [cr, cg, cb] = palette[(i + k + st * 2) % palette.length];
            propTomes.push({
              x: bx + (st * 0.012),
              y: seg.topY + 0.022 + st * 0.044,
              z: bz,
              sx: 0.22,
              sy: 0.042,
              sz: 0.30,
              rotY: (subH * 3.14) + st * 0.22,
              r: cr,
              g: cg,
              b: cb,
            });
          }
        }
      }

      // Behind-Your-Back Reality Shift Totem (1 per chunk on wide or long segments!)
      if (mutables.length < 1 && (seg.sx > 3.2 || seg.sz > 3.2) && h > 0.72) {
        const mGroup = new THREE.Group();
        // Tall uncanny 6-book vertical stack
        for (let b = 0; b < 6; b++) {
          const bk = new THREE.Mesh(
            new THREE.BoxGeometry(0.25 - b * 0.01, 0.048, 0.33 - b * 0.01),
            b % 2 === 0 ? this.woodMat : this.pageMat
          );
          bk.position.set(0, 0.024 + b * 0.049, 0);
          bk.rotation.y = b * 0.28;
          mGroup.add(bk);
        }

        const spanX = seg.orientation === 'X' ? seg.sx * 0.34 : seg.sx * 0.25;
        const spanZ = seg.orientation === 'Z' ? seg.sz * 0.34 : seg.sz * 0.25;
        const posA = new THREE.Vector3(seg.cx - spanX, seg.topY, seg.cz - spanZ);
        const posB = new THREE.Vector3(seg.cx + spanX, seg.topY, seg.cz + spanZ);

        mGroup.position.copy(posA);
        group.add(mGroup);

        mutables.push({
          group: mGroup,
          posA,
          posB,
          rotYA: 0.2,
          rotYB: 2.35,
          stateB: false,
          seenCurrentState: false,
          behindTimer: 0,
        });
      }
    }

    if (propTomes.length > 0) {
      const tomeMesh = new THREE.InstancedMesh(
        this.centerBoxGeo,
        this.woodMat,
        propTomes.length
      );
      const dummy = new THREE.Object3D();
      const colObj = new THREE.Color();
      propTomes.forEach((t, idx) => {
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(t.sx, t.sy, t.sz);
        dummy.updateMatrix();
        tomeMesh.setMatrixAt(idx, dummy.matrix);
        colObj.setRGB(t.r * 1.35, t.g * 1.35, t.b * 1.35);
        tomeMesh.setColorAt(idx, colObj);
      });
      tomeMesh.instanceMatrix.needsUpdate = true;
      if (tomeMesh.instanceColor) tomeMesh.instanceColor.needsUpdate = true;
      tomeMesh.frustumCulled = false;
      group.add(tomeMesh);
    }
  }

  /**
   * Builds the iconic Multi-Tier Suspended Book & Timber Lattice Canopy from Photo 2!
   */
  private buildLatticeCanopyTrusses(startGx: number, startGz: number, group: THREE.Group): void {
    const chunkCenterX = (startGx + CHUNK_CELLS * 0.5 - 0.5) * GRID_PITCH;
    const chunkCenterZ = FIRST_ROW_Z + (startGz + CHUNK_CELLS * 0.5 - 0.5) * GRID_PITCH;

    const bookRows: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }> = [];
    const struts: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; rotZ: number; rotX: number }> = [];

    // Two elevated horizontal book-row tiers overhead (Y = +9.4m and Y = +14.2m)
    const tiers = [9.4, 14.2];
    for (const ty of tiers) {
      for (let i = 0; i < 3; i++) {
        const zLine = FIRST_ROW_Z + (startGz + i * 4 + 1) * GRID_PITCH;
        bookRows.push({
          x: chunkCenterX,
          y: ty + 1.15,
          z: zLine,
          sx: CHUNK_SIZE + 0.05,
          sy: 1.15,
          sz: 0.48,
        });

        const xBeam = (startGx + i * 4 + 2) * GRID_PITCH;
        struts.push({
          x: xBeam,
          y: ty - 0.12,
          z: chunkCenterZ,
          sx: 0.18,
          sy: 0.24,
          sz: CHUNK_SIZE + 0.05,
          rotZ: 0,
          rotX: 0,
        });

        // Diagonal wooden truss braces between tiers (exact detail at top of Photo 2!)
        struts.push({
          x: xBeam + 1.4,
          y: ty + 2.1,
          z: zLine,
          sx: 0.12,
          sy: 4.8,
          sz: 0.12,
          rotZ: 0.52,
          rotX: 0.18,
        });
      }
    }

    const dummy = new THREE.Object3D();
    if (bookRows.length > 0) {
      const bInst = new THREE.InstancedMesh(this.topAlignedBoxGeo, this.bookcaseMat, bookRows.length);
      bookRows.forEach((r, idx) => {
        dummy.position.set(r.x, r.y, r.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(r.sx, r.sy, r.sz);
        dummy.updateMatrix();
        bInst.setMatrixAt(idx, dummy.matrix);
      });
      bInst.instanceMatrix.needsUpdate = true;
      bInst.frustumCulled = false;
      group.add(bInst);
    }

    if (struts.length > 0) {
      const sInst = new THREE.InstancedMesh(this.centerBoxGeo, this.woodMat, struts.length);
      struts.forEach((s, idx) => {
        dummy.position.set(s.x, s.y, s.z);
        dummy.rotation.set(s.rotX, 0, s.rotZ);
        dummy.scale.set(s.sx, s.sy, s.sz);
        dummy.updateMatrix();
        sInst.setMatrixAt(idx, dummy.matrix);
      });
      dummy.rotation.set(0, 0, 0);
      sInst.instanceMatrix.needsUpdate = true;
      sInst.frustumCulled = false;
      group.add(sInst);
    }
  }

  private buildFarSuperChunk(scx: number, scz: number): THREE.Group {
    const group = new THREE.Group();
    const startGx = scx * SUPER_CELLS;
    const startGz = scz * SUPER_CELLS;

    const farBoxes: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }> = [];
    const farHalos: Array<{ x: number; y: number; z: number; color: number }> = [];

    for (let lz = 0; lz < SUPER_CELLS; lz += 2) {
      for (let lx = 0; lx < SUPER_CELLS; lx += 2) {
        const gx = startGx + lx;
        const gz = startGz + lz;
        const c = this.evaluateGridCell(gx, gz);
        const wx = gx * GRID_PITCH;
        const wz = FIRST_ROW_Z + gz * GRID_PITCH;

        if (c.occupied) {
          const top = c.pierceCeiling ? UPPER_VOID_TOP_Y : c.topY - 0.18;
          farBoxes.push({
            x: wx,
            y: top,
            z: wz,
            sx: c.orientation === 'X' ? GRID_PITCH + SHELF_WIDTH * 0.85 : SHELF_WIDTH * 0.84,
            sy: c.pierceCeiling ? 165.0 : 120.0,
            sz: c.orientation === 'Z' ? GRID_PITCH + SHELF_WIDTH * 0.85 : SHELF_WIDTH * 0.84,
          });
        }

        // Far ceiling silhouettes so distant ceiling is never empty!
        if (c.ceilingBottomY !== null && (lx % 4 === 0) && (lz % 4 === 0)) {
          farBoxes.push({
            x: wx,
            y: UPPER_VOID_TOP_Y,
            z: wz,
            sx: GRID_PITCH * 3.8,
            sy: Math.max(4.0, UPPER_VOID_TOP_Y - c.ceilingBottomY),
            sz: GRID_PITCH * 3.8,
          });
        }

        if (c.isBeaconPeak && (c.beaconAlwaysLit || this.kindledBeaconIds.has(`beacon_${gx}_${gz}`))) {
          farHalos.push({ x: wx, y: c.topY + 0.35, z: wz, color: 0xffd296 });
        } else if (c.hasFluorescentTube && c.ceilingBottomY !== null) {
          farHalos.push({ x: wx, y: c.ceilingBottomY - 0.2, z: wz, color: 0xc2ebff });
        }
      }
    }

    if (farBoxes.length > 0) {
      const inst = new THREE.InstancedMesh(this.topAlignedBoxGeo, this.bookcaseMat, farBoxes.length);
      const dummy = new THREE.Object3D();
      farBoxes.forEach((b, i) => {
        dummy.position.set(b.x, b.y, b.z);
        dummy.scale.set(b.sx, b.sy, b.sz);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.frustumCulled = false;
      group.add(inst);
    }

    for (const h of farHalos) {
      const sp = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.textures.glowSprite,
          color: h.color,
          blending: THREE.AdditiveBlending,
          transparent: true,
          opacity: 0.70,
          depthWrite: false,
        })
      );
      sp.position.set(h.x, h.y, h.z);
      sp.scale.set(3.8, 2.8, 1.0);
      group.add(sp);
    }

    this.scene.add(group);
    return group;
  }

  private createBeaconObject(
    id: string,
    pos: THREE.Vector3,
    kindled: boolean,
    fragmentIndex: number,
    parentGroup: THREE.Group,
    alwaysLit = false
  ): InteractiveBeacon {
    const holder = new THREE.Group();
    holder.position.copy(pos);

    const base = new THREE.Mesh(this.lampBaseGeo, this.bronzeMat);
    base.position.set(0, 0.045, 0);
    holder.add(base);

    const bulb = new THREE.Mesh(
      this.lampCylinderGeo,
      kindled ? this.bulbLitMat : this.bulbDimMat
    );
    bulb.position.set(0, 0.25, 0);
    holder.add(bulb);

    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.172, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5),
      this.bronzeMat
    );
    cap.position.set(0, 0.425, 0);
    holder.add(cap);

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.textures.glowSprite,
        color: kindled ? 0xffe0b2 : 0xc47e3f,
        blending: THREE.AdditiveBlending,
        transparent: true,
        opacity: kindled ? 0.88 : 0.40,
        depthWrite: false,
      })
    );
    halo.position.set(0, 0.30, 0);
    halo.scale.set(kindled ? 3.0 : 1.45, kindled ? 3.0 : 1.45, 1.0);
    holder.add(halo);

    let folioGroup: THREE.Group | null = null;
    if (!alwaysLit || id === 'entrance_lectern') {
      folioGroup = new THREE.Group();
      folioGroup.position.set(0, 0.025, 0.30);
      folioGroup.rotation.y = 0.22;

      const cover = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.025, 0.24), this.woodMat);
      folioGroup.add(cover);

      const pageL = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.018, 0.21), this.pageMat);
      pageL.position.set(-0.078, 0.018, 0);
      pageL.rotation.z = 0.06;
      folioGroup.add(pageL);

      const pageR = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.018, 0.21), this.pageMat);
      pageR.position.set(0.078, 0.018, 0);
      pageR.rotation.z = -0.06;
      folioGroup.add(pageR);

      holder.add(folioGroup);
    }

    parentGroup.add(holder);

    return {
      id,
      position: pos.clone(),
      kindled,
      alwaysLit,
      fragmentIndex,
      bulbMesh: bulb,
      haloSprite: halo,
      folioGroup,
    };
  }

  public kindleBeacon(beacon: InteractiveBeacon): boolean {
    const newlyLit = !beacon.kindled;
    beacon.kindled = true;
    this.kindledBeaconIds.add(beacon.id);
    beacon.bulbMesh.material = this.bulbLitMat;
    const mat = beacon.haloSprite.material as THREE.SpriteMaterial;
    mat.color.setHex(0xffe0b2);
    mat.opacity = 0.92;
    beacon.haloSprite.scale.set(3.2, 3.2, 1.0);
    return newlyLit;
  }

  public findNearestInteractiveBeacon(playerPos: THREE.Vector3, maxDist = 2.65): InteractiveBeacon | null {
    let best: InteractiveBeacon | null = null;
    let bestD2 = maxDist * maxDist;

    const check = (b: InteractiveBeacon) => {
      if (b.alwaysLit && b.id !== 'entrance_lectern') return;
      const dx = b.position.x - playerPos.x;
      const dy = b.position.y + 0.3 - (playerPos.y + 1.0);
      const dz = b.position.z - playerPos.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = b;
      }
    };

    for (const b of this.entranceBeacons) check(b);
    for (const chunk of this.nearChunks.values()) {
      for (const b of chunk.beacons) check(b);
    }
    return best;
  }

  private updateLightsAndAnomalies(
    playerPos: THREE.Vector3,
    camForward: THREE.Vector3,
    camRight: THREE.Vector3,
    dt: number,
    time: number
  ): void {
    this.globalRealityShiftCooldown = Math.max(0, this.globalRealityShiftCooldown - dt);
    this.globalBuzzCooldown = Math.max(0, this.globalBuzzCooldown - dt);

    const lightCandidates: Array<{
      pos: THREE.Vector3;
      color: number;
      intensity: number;
      d2: number;
    }> = [];

    const collectBeacon = (b: InteractiveBeacon) => {
      const pulse = 1.0 + Math.sin(time * 2.3 + b.position.x * 0.7) * (b.kindled ? 0.04 : 0.14);
      const baseScale = b.kindled ? 3.0 : 1.45;
      b.haloSprite.scale.setScalar(baseScale * pulse);

      const d2 = b.position.distanceToSquared(playerPos);
      if (d2 < 65 * 65) {
        lightCandidates.push({
          pos: new THREE.Vector3(b.position.x, b.position.y + 0.65, b.position.z),
          color: b.kindled ? 0xffce8a : 0xc97b3a,
          intensity: b.kindled ? 3.1 : 0.75,
          d2,
        });
      }
    };

    for (const b of this.entranceBeacons) collectBeacon(b);

    const toVec = new THREE.Vector3();

    for (const chunk of this.nearChunks.values()) {
      for (const b of chunk.beacons) collectBeacon(b);

      // 1. Update Overhead Fluorescent Fixtures & Broken Flickering Plafonds!
      for (const fl of chunk.flickers) {
        const d2 = fl.pos.distanceToSquared(playerPos);
        let brightness = 1.0;

        if (fl.brokenSeverity > 0) {
          // Realistic dying magnetic-ballast fluorescent stutter wave
          const wave =
            Math.sin(time * 19.7 + fl.phase) *
            Math.sin(time * 7.3 + fl.phase * 2.1) *
            Math.cos(time * 2.9 + fl.phase * 0.5);
          const drop = wave > 0.36 ? 0.06 : wave < -0.52 ? 0.28 : 1.0;
          const prevBright = fl.currentBrightness;
          brightness = drop;
          fl.currentBrightness = brightness;

          const tMat = fl.tubeMesh.material as THREE.MeshBasicMaterial;
          tMat.color.setRGB(0.85 * brightness, 0.95 * brightness, 1.0 * brightness);
          (fl.halo.material as THREE.SpriteMaterial).opacity = 0.58 * brightness;

          // Trigger localized 3D electrical buzz when tube stutters nearby!
          if (d2 < 17 * 17 && prevBright > 0.7 && brightness < 0.3 && this.globalBuzzCooldown <= 0) {
            this.globalBuzzCooldown = 0.22 + Math.random() * 0.35;
            toVec.subVectors(fl.pos, playerPos).normalize();
            const pan = toVec.dot(camRight);
            const prox = 1.0 - Math.sqrt(d2) / 17.0;
            this.sound.playFluorescentStutter(pan, prox);
          }
        }

        if (d2 < 46 * 46) {
          lightCandidates.push({
            pos: fl.pos,
            color: 0xc2e8ff,
            intensity: 2.85 * brightness,
            d2,
          });
        }
      }

      // 2. Localized Whispering / Rustling Shelf Anomalies!
      for (const wn of chunk.whispers) {
        wn.cooldown -= dt;
        const d2 = wn.pos.distanceToSquared(playerPos);
        if (d2 < 8.5 * 8.5 && wn.cooldown <= 0) {
          wn.cooldown = 22.0 + Math.random() * 24.0;
          toVec.subVectors(wn.pos, playerPos).normalize();
          const pan = toVec.dot(camRight);
          const prox = 1.0 - Math.sqrt(d2) / 8.5;
          this.sound.playAnomalyWhisperPulse(pan, prox);
        }
      }

      // 3. Behind-Your-Back Reality Shifts ("меняющиеся детали, если обернуться")!
      for (const mut of chunk.mutables) {
        const curWorldPos = mut.group.position;
        const dist = curWorldPos.distanceTo(playerPos);
        if (dist > 22.0 || dist < 2.2) continue;

        toVec.subVectors(curWorldPos, playerPos).normalize();
        const facingDot = toVec.dot(camForward);

        if (facingDot > 0.48 && dist < 16.5) {
          mut.seenCurrentState = true;
          mut.behindTimer = 0;
        } else if (mut.seenCurrentState && facingDot < -0.45) {
          // Object is strictly behind player's back!
          mut.behindTimer += dt;
          if (mut.behindTimer > 1.25 && this.globalRealityShiftCooldown <= 0) {
            this.globalRealityShiftCooldown = 19.0 + Math.random() * 14.0;
            mut.stateB = !mut.stateB;
            mut.seenCurrentState = false;
            mut.behindTimer = 0;
            mut.group.position.copy(mut.stateB ? mut.posB : mut.posA);
            mut.group.rotation.y = mut.stateB ? mut.rotYB : mut.rotYA;

            const pan = toVec.dot(camRight);
            this.sound.playSubtleShiftBehind(pan);
          }
        }
      }
    }

    lightCandidates.sort((a, b) => a.d2 - b.d2);

    for (let i = 0; i < this.dynamicLightPool.length; i++) {
      const pl = this.dynamicLightPool[i];
      if (i < lightCandidates.length) {
        const c = lightCandidates[i];
        pl.position.copy(c.pos);
        pl.color.setHex(c.color);
        pl.intensity = c.intensity;
      } else {
        pl.intensity = 0;
      }
    }
  }

  public findDramaticFallTargetChamber(): { x: number; z: number; impactY: number } {
    const baseGx = (Math.random() < 0.5 ? -1 : 1) * (110 + Math.floor(Math.random() * 90));
    const baseGz = -130 - Math.floor(Math.random() * 110);

    for (let dz = 0; dz < 16; dz++) {
      for (let dx = 0; dx < 16; dx++) {
        const gx = baseGx + dx;
        const gz = baseGz - dz;
        const c = this.evaluateGridCell(gx, gz);
        if (c.occupied && !c.pierceCeiling && c.topY < -5.0 && c.topY > -24.0) {
          return {
            x: gx * GRID_PITCH,
            z: FIRST_ROW_Z + gz * GRID_PITCH,
            impactY: c.topY,
          };
        }
      }
    }

    return {
      x: baseGx * GRID_PITCH,
      z: FIRST_ROW_Z + baseGz * GRID_PITCH,
      impactY: -14.5,
    };
  }

  public getLocalShelfReferenceY(x: number, z: number): number {
    if (z >= ENTRANCE_FRONT_Z - 0.5 && Math.abs(x) <= 9.0) return 0.0;
    const gx = Math.round(x / GRID_PITCH);
    const gz = Math.round((z - FIRST_ROW_Z) / GRID_PITCH);
    let minNearTop = 999;
    let found = false;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const c = this.evaluateGridCell(gx + dx, gz + dz);
        if (c.occupied && !c.pierceCeiling && c.topY < 18.0) {
          found = true;
          if (c.topY < minNearTop) minNearTop = c.topY;
        }
      }
    }
    return found ? minNearTop : -14.0;
  }

  private insertColliderIntoGrid(col: AABBCollider): void {
    const minCx = Math.floor(col.minX / this.spatialCellSize);
    const maxCx = Math.floor(col.maxX / this.spatialCellSize);
    const minCz = Math.floor(col.minZ / this.spatialCellSize);
    const maxCz = Math.floor(col.maxZ / this.spatialCellSize);

    for (let z = minCz; z <= maxCz; z++) {
      for (let x = minCx; x <= maxCx; x++) {
        const k = `${x},${z}`;
        let bucket = this.spatialGrid.get(k);
        if (!bucket) {
          bucket = [];
          this.spatialGrid.set(k, bucket);
        }
        bucket.push(col);
      }
    }
  }

  private removeColliderFromGrid(col: AABBCollider): void {
    const minCx = Math.floor(col.minX / this.spatialCellSize);
    const maxCx = Math.floor(col.maxX / this.spatialCellSize);
    const minCz = Math.floor(col.minZ / this.spatialCellSize);
    const maxCz = Math.floor(col.maxZ / this.spatialCellSize);

    for (let z = minCz; z <= maxCz; z++) {
      for (let x = minCx; x <= maxCx; x++) {
        const k = `${x},${z}`;
        const bucket = this.spatialGrid.get(k);
        if (!bucket) continue;
        const idx = bucket.indexOf(col);
        if (idx !== -1) bucket.splice(idx, 1);
        if (bucket.length === 0) this.spatialGrid.delete(k);
      }
    }
  }

  public queryCollidersNear(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    out: AABBCollider[]
  ): void {
    out.length = 0;
    const minCx = Math.floor(minX / this.spatialCellSize);
    const maxCx = Math.floor(maxX / this.spatialCellSize);
    const minCz = Math.floor(minZ / this.spatialCellSize);
    const maxCz = Math.floor(maxZ / this.spatialCellSize);

    for (let z = minCz; z <= maxCz; z++) {
      for (let x = minCx; x <= maxCx; x++) {
        const bucket = this.spatialGrid.get(`${x},${z}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const c = bucket[i];
          if (out.indexOf(c) === -1) {
            out.push(c);
          }
        }
      }
    }
  }

  private removeNearChunk(chunk: NearChunkData): void {
    for (const col of chunk.colliders) {
      this.removeColliderFromGrid(col);
    }
    this.disposeGroupInstanced(chunk.group);
    this.scene.remove(chunk.group);
  }

  private disposeGroupInstanced(grp: THREE.Group): void {
    grp.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        obj.dispose();
      } else if (obj instanceof THREE.Sprite) {
        obj.material.dispose();
      }
    });
  }

  public registerInitialColliders(): void {
    for (const col of this.entranceColliders) {
      this.insertColliderIntoGrid(col);
    }
  }
}
