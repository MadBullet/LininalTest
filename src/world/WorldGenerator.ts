import {libraryStudyEnabled} from './LibraryStudy';
import { findCornerShadow } from './CornerPresence';
import { sampleSpaceSurface, spacesInBounds, type SpaceMaterial } from './SpatialArchitecture';
import { sampleRegion } from './RegionLayout';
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
import { sampleZoneAt, sampleSubSpaceAt, ZoneId } from './ZoneSystem';
import { isMainRoute, nearMainRoute, upperTierHeight, sampleArchitecture, sampleAnomalyRoom, ROUTE_WIDTH, mod } from './LibraryLayout';
import { PresenceDirector, PresenceEvent } from './PresenceDirector';

// Core architectural dimensions:
// 0.90m shelf top + 1.00m clear chasm = 1.90m universal lattice pitch
export const SHELF_WIDTH = 0.90;
export const CHASM_GAP = 1.00;
export const GRID_PITCH = SHELF_WIDTH + CHASM_GAP; // 1.90m
export const CEILING_Y = 11.2;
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
  procedural?:boolean;
  periodicRoof?:boolean;
}

interface FlickeringFixture {
  pos: THREE.Vector3;
  tubeMesh: THREE.Mesh;
  halo: THREE.Sprite;
  phase: number;
  brokenSeverity: number;
  currentBrightness: number;
  switchedOffBehind: boolean;
  seenLit: boolean;
}

interface MutableWallShift {
  mesh: THREE.Mesh;
  crownMesh: THREE.Mesh;
  collider: AABBCollider;
  posA: THREE.Vector3;
  posB: THREE.Vector3;
  rotYA: number;
  rotYB: number;
  sx: number;
  sy: number;
  sz: number;
  stateB: boolean;
  seenCurrentState: boolean;
  behindTimer: number;
}

interface SwayingPlaque {
  pivot: THREE.Group;
  phase: number;
}

interface WhisperNode {
  pos: THREE.Vector3;
  cooldown: number;
}

export interface CellSample {
  occupied: boolean;
  topY: number;
  orientation: 'X' | 'Z';
  widePlatform: boolean;
  pierceCeiling: boolean;
  ceilingBottomY: number | null;
  /** Low sagging bookcase lintel (~1.08m clearance above deck) for Sprint-Sliding underneath! */
  slideBeamBottomY: number | null;
  hasOpenLatticeTruss: boolean;
  hasFluorescentTube: boolean;
  isDeepTerrace: boolean;
  /** Zone 6 (Photo 8): Walkable plaza whose floor itself is flush upward-facing book spines! */
  isBookFloor: boolean;
  /** Zone 9: Card-catalog cabinet surface with protruding climbable drawers */
  isCatalogCabinet: boolean;
  /** Zone 7 (Photo 7): Narrow iron railing along atrium gallery edge */
  hasIronRailing: boolean;
  zoneId: ZoneId;
  seamIntensity: number;
  mainRoute?: boolean;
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
  zoneId: ZoneId;
  isCatalog: boolean;
  hasIronRailing: boolean;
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
  flickers: FlickeringFixture[];
  mutables: MutableWallShift[];
  plaques: SwayingPlaque[];
  whispers: WhisperNode[];
}

export type GraphicsQuality = 'ultra' | 'high' | 'medium';

export class WorldGenerator {
  private proceduralCollision=true;
  private volumeColliderCache=new WeakMap<object,AABBCollider[]>();
  public personalColliders:AABBCollider[]|null=null;
  private scene: THREE.Scene;
  private textures: ProceduralTextureLibrary;
  private atmosphere: AtmosphereUniforms;
  private sound: SoundEngine;
  private seed: number;

  // Materials
  private bookcaseMat!: THREE.MeshStandardMaterial;
  private catalogMat!: THREE.MeshStandardMaterial;
  private woodMat!: THREE.MeshStandardMaterial;
  private bookPropMat!: THREE.MeshStandardMaterial;
  private ceilingMat!: THREE.MeshStandardMaterial;
  private marbleMat!: THREE.MeshStandardMaterial;
  private marbleOpaqueMat!: THREE.MeshStandardMaterial;
  private bulbLitMat!: THREE.MeshBasicMaterial;
  private tubeSteadyMat!: THREE.MeshBasicMaterial;
  private lightSlitMat!: THREE.MeshBasicMaterial;
  private ironMat!: THREE.MeshStandardMaterial;
  private plaqueMats: THREE.MeshStandardMaterial[] = [];

  // Unit geometries
  private topAlignedBoxGeo!: THREE.BoxGeometry;
  private bottomAlignedBoxGeo!: THREE.BoxGeometry;
  private centerBoxGeo!: THREE.BoxGeometry;

  // Entrance Terrace permanent objects
  private entranceGroup = new THREE.Group();
  private entranceReflector: Reflector | null = null;
  private entranceColliders: AABBCollider[] = [];

  // Recursive Fall ceiling breakthrough shaft
  private ceilingShaftGroup = new THREE.Group();
  private ceilingHolePos: { x: number; z: number; active: boolean } = { x: 0, z: 0, active: false };

  // Peripheral Shadow Presence ("краем глаза")
  private shadowGroup = new THREE.Group();
  private shadowBodyMats: THREE.ShaderMaterial[] = [];
  private projectiles: Array<{mesh: THREE.Mesh; velocity: THREE.Vector3; age: number; returning: boolean; sleeping?: boolean}> = [];
  private bookThrowCooldown = 0;
  private returnThrows: Array<{delay: number; origin: THREE.Vector3; target: THREE.Vector3}> = [];
  private fragile: Array<{mesh: THREE.Mesh; col: AABBCollider; timer: number; fallen: boolean; homeY: number}> = [];
  private presenceDirector = new PresenceDirector();
  public parkourBusy=false;
  private tailStepDelay=0;
  private tailSteps=0;
  private tailCooldown=0;
  private presencePreviousPos: THREE.Vector3 | null = null;
  private roomAnticipation = 0;
  private orbitStep: {remaining:number; delay:number; phase:number} | null = null;
  private visualPresences: Array<{mesh:THREE.Mesh; age:number; kind:PresenceEvent; origin:THREE.Vector3; seen:boolean; trace:boolean}> = [];
  private visitedPresenceSites = new Set<string>();
  private paperSheetGeo = this.createPaperSheetGeometry();
  private paperEdgeMat = new THREE.MeshStandardMaterial({color:0xc5bfae,roughness:.98});
  private dustTraceMat = new THREE.ShaderMaterial({transparent:true,depthWrite:false,
    vertexShader:`varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 vUv; void main(){vec2 p=vUv;float grain=fract(sin(dot(floor(p*90.),vec2(12.9898,78.233)))*43758.5453);float edge=smoothstep(0.,.2,p.x)*smoothstep(0.,.2,1.-p.x)*smoothstep(0.,.12,p.y)*smoothstep(0.,.12,1.-p.y);float broken=.6+.4*sin(p.y*23.+sin(p.y*31.));gl_FragColor=vec4(vec3(.10,.085,.06),edge*broken*grain*.26);}`});
  private paperMat = new THREE.MeshStandardMaterial({color: 0xb2aea1, roughness: 0.98, side: THREE.DoubleSide});
  private shadowActive = false;
  private shadowRetreating = false;
  private shadowTimer = 0;
  private shadowMaxLife = 2.4;
  private shadowRetreatTimer = 0;
  private shadowSpawnCooldown = 9.0;
  private shadowStartPos = new THREE.Vector3();
  private shadowHidePos = new THREE.Vector3();

  // Dynamic PointLight pool
  private dynamicLightPool: THREE.PointLight[] = [];

  // Active streamed chunks
  private nearChunks = new Map<string, NearChunkData>();
  private farSuperChunks = new Map<string, THREE.Group>();

  // Spatial AABB collider hash
  private spatialGrid = new Map<string, AABBCollider[]>();
  private readonly spatialCellSize = 4.0;

  private nearRadius = 4;
  private farRadius = 5;
  private globalRealityShiftCooldown = 6.0;
  private lightOffBehindCooldown = 12.0;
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
    this.paperMat.color.setHex(0xeee9df);
    this.paperEdgeMat.color.setHex(0xeee9df);
    this.paperEdgeMat.normalScale.set(.18,.18);
    this.paperMat.map = this.textures.paper.map;
    this.paperMat.normalMap = this.textures.paper.normalMap;
    this.paperMat.roughnessMap = this.textures.paper.roughnessMap;
    this.paperMat.normalScale.set(.32,.32);
    this.paperEdgeMat.map = this.textures.paperEdges.map;
    this.paperEdgeMat.normalMap = this.textures.paperEdges.normalMap;
    this.paperEdgeMat.roughnessMap = this.textures.paperEdges.roughnessMap;
    applyLiminalAtmosphere(this.paperMat,this.atmosphere,'none','paper');
    applyLiminalAtmosphere(this.paperEdgeMat,this.atmosphere,'none','paper-edges');
    this.initDynamicLightPool();
    this.initPeripheralShadowFigure();
    this.scene.add(this.ceilingShaftGroup);
    this.buildEntranceArchitecture();
  }

  public getSeed(): number {
    return this.seed;
  }

  public setQuality(q: GraphicsQuality): void {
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

    this.bookcaseMat = new THREE.MeshStandardMaterial({
      map: this.textures.bookcase.map,
      normalMap: this.textures.bookcase.normalMap,
      normalScale: new THREE.Vector2(1.35, 1.35),
      roughnessMap: this.textures.bookcase.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
    });
    applyLiminalAtmosphere(this.bookcaseMat, this.atmosphere, 'bookcase', 'books');

    this.catalogMat = new THREE.MeshStandardMaterial({
      map: this.textures.catalogCabinet.map,
      normalMap: this.textures.catalogCabinet.normalMap,
      normalScale: new THREE.Vector2(1.5, 1.5),
      roughnessMap: this.textures.catalogCabinet.roughnessMap,
      roughness: 0.92,
      metalness: 0.08,
    });
    applyLiminalAtmosphere(this.catalogMat, this.atmosphere, 'bookcase', 'catalog');

    this.woodMat = new THREE.MeshStandardMaterial({
      map: this.textures.wood.map,
      normalMap: this.textures.wood.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughnessMap: this.textures.wood.roughnessMap,
      roughness: 0.92,
      metalness: 0.04,
    });
    applyLiminalAtmosphere(this.woodMat, this.atmosphere, 'wood', 'oak');

    // Dedicated Book Cover & Paper Page-Block material (ZERO wood plank texture!)
    this.bookPropMat = new THREE.MeshStandardMaterial({
      map: this.textures.bookProp.map,
      normalMap: this.textures.bookProp.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: this.textures.bookProp.roughnessMap,
      roughness: 0.88,
      metalness: 0.02,
    });
    applyLiminalAtmosphere(this.bookPropMat, this.atmosphere, 'bookprop', 'tomeprop');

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
      color: new THREE.Color(0xefe2cc),
    });

    this.tubeSteadyMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xdcf2ff),
    });

    this.lightSlitMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xdce4ea),
    });

    this.ironMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x1e1d1b),
      roughness: 0.48,
      metalness: 0.68,
    });
    applyLiminalAtmosphere(this.ironMat, this.atmosphere, 'none', 'iron');

    this.plaqueMats = this.textures.sectorPlaques.map((tex, i) => {
      const m = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.62,
        metalness: 0.45,
      });
      applyLiminalAtmosphere(m, this.atmosphere, 'none', `plaque_${i}`);
      return m;
    });
  }

  private initDynamicLightPool(): void {
    for (let i = 0; i < 8; i++) {
      const pl = new THREE.PointLight(0xc2e8ff, 0, 26, 1.65);
      pl.castShadow = false;
      this.scene.add(pl);
      this.dynamicLightPool.push(pl);
    }
  }

  /**
   * Builds a domain-warped, non-anatomical spatial tear visible in peripheral vision
   * ("краем глаза") and slips behind a shelf edge the instant you turn toward it!
   */
  private initPeripheralShadowFigure(): void {
    this.shadowGroup.visible = false;
    this.shadowBodyMats = [];

    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: {time: {value: 0}, opacity: {value: 0.85}, shape: {value: 0}},
      vertexShader: `varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 vUv; uniform float time; uniform float opacity; uniform float shape;
      float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float n(vec2 p){vec2 i=floor(p), f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
      float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<4;i++){v+=a*n(p);p=p*2.13+7.1;a*=.5;}return v;}
      void main(){vec2 p=(vUv-.5)*2.;p.x*=.8+mod(shape,3.)*.22;p.y+=sin(p.x*3.+shape)*.16;p+=vec2(sin(p.y*4.+shape)*.12,0.);vec2 warp=vec2(fbm(p*3.+time*.17+shape*9.),fbm(p*4.-time*.13-shape*7.));float d=length(p+(.5-warp)*.95);float tear=1.-smoothstep(.25,.85,d+fbm(p*9.+warp*3.)*.45);float edge=sin(p.y*19.+warp.x*16.+time*3.)*.08;gl_FragColor=vec4(vec3(.009,.008,.014),clamp(tear+edge*tear,0.,1.)*opacity);}`
    });
    this.shadowBodyMats.push(mat);
    const tear = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 4.2), mat);
    tear.position.y = 1.6;
    this.shadowGroup.add(tear);

    this.scene.add(this.shadowGroup);
  }

  public setCeilingBreakthroughHole(active: boolean, x = 0, z = 0): void {
    this.ceilingHolePos = { x, z, active };
    this.ceilingShaftGroup.clear();
    if (!active) return;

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
    if(libraryStudyEnabled()){this.entranceColliders=[];return;}
    this.entranceReflector?.dispose();
    this.disposeGroupInstanced(this.entranceGroup);
    this.entranceGroup.clear();
    this.entranceColliders = [];

    const terraceW = 17.1;
    const terraceD = 12.6;
    const terraceCenterZ = ENTRANCE_FRONT_Z + terraceD * 0.5;

    const terracePier = new THREE.Mesh(this.topAlignedBoxGeo, this.marbleOpaqueMat);
    terracePier.position.set(0, -0.015, terraceCenterZ);
    terracePier.scale.set(terraceW, ABYSS_SHELF_HEIGHT, terraceD);
    this.entranceGroup.add(terracePier);

    const reflGeo = new THREE.PlaneGeometry(terraceW, terraceD);
    this.entranceReflector = new Reflector(reflGeo, {
      clipBias: 0.003,
      textureWidth: Math.min(1024, window.innerWidth),
      textureHeight: Math.min(1024, window.innerHeight),
      color: 0x4b4036,
    });
    this.entranceReflector.rotation.x = -Math.PI / 2;
    this.entranceReflector.position.set(0, 0.0, terraceCenterZ);
    this.entranceGroup.add(this.entranceReflector);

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

    // An extended full-depth bookcase crown joins the marble threshold to the
    // primary shelf avenue. It is not a suspended bridge across the abyss.
    const thresholdStack=new THREE.Mesh(this.topAlignedBoxGeo,this.bookcaseMat);
    thresholdStack.position.set(0,0,ENTRANCE_FRONT_Z-.5);
    thresholdStack.scale.set(ROUTE_WIDTH,ABYSS_SHELF_HEIGHT,1.2);
    this.entranceGroup.add(thresholdStack);
    this.entranceColliders.push({minX:-ROUTE_WIDTH/2,maxX:ROUTE_WIDTH/2,minY:-90,maxY:0,minZ:ENTRANCE_FRONT_Z-1.1,maxZ:ENTRANCE_FRONT_Z+.1,surface:'wood',climbable:true});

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

    // Stepped 3D Book-Ceiling Bays above Entrance Terrace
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

    // Subtle non-interactive plinth sconces along entrance terrace edges for realistic marble reflections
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
          color: 0xd9b88c,
          blending: THREE.AdditiveBlending,
          transparent: true,
          opacity: 0.48,
          depthWrite: false,
        })
      );
      glow.position.set(sx, 0.28, sz);
      glow.scale.set(1.3, 0.95, 1.0);
      this.entranceGroup.add(glow);

      const miniBulb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), this.bulbLitMat);
      miniBulb.position.set(sx, 0.16, sz);
      this.entranceGroup.add(miniBulb);
    }

    const entranceLightL = new THREE.PointLight(0xd8bd98, 1.65, 20, 1.6);
    entranceLightL.position.set(-6.8, 1.6, -1.2);
    this.entranceGroup.add(entranceLightL);

    const entranceLightR = new THREE.PointLight(0xd8bd98, 1.65, 20, 1.6);
    entranceLightR.position.set(6.8, 1.6, -1.2);
    this.entranceGroup.add(entranceLightR);

    this.registerInitialColliders();
    this.scene.add(this.entranceGroup);
  }

  /**
   * Universal 12-Sector Procedural Megastructure Evaluator (ZERO lamps with notes, ZERO doors!).
   */
  public evaluateGridCell(gx:number,gz:number):CellSample {
    const x=gx*GRID_PITCH,z=FIRST_ROW_Z+gz*GRID_PITCH,surface=sampleSpaceSurface(x,z,this.seed);
    return {occupied:surface!==null,topY:surface?.top??-8,zoneId:surface?.zone??sampleZoneAt(x,z,this.seed).primary,
      orientation:'X',widePlatform:true,pierceCeiling:surface?.wall??false,ceilingBottomY:surface?.roof??null,
      slideBeamBottomY:null,hasOpenLatticeTruss:false,hasFluorescentTube:false,isDeepTerrace:surface?.material==='stone',
      isBookFloor:surface?.material==='pale',isCatalogCabinet:surface?.material==='catalog',hasIronRailing:false,seamIntensity:0,mainRoute:false};
  }

  private evaluateGridCellLegacy(gx: number, gz: number): CellSample {
    const c = this.evaluateBaseCell(gx, gz);
    const wx = gx * GRID_PITCH, wz = FIRST_ROW_Z + gz * GRID_PITCH;
    const route = isMainRoute(gx,gz);
    const entranceTerrace = wz > ENTRANCE_FRONT_Z-.3 && wz < 10.9 && Math.abs(wx)<9.7;
    if(entranceTerrace || (!nearMainRoute(gx,gz,2) && (Math.hypot(wx,wz)<18 || (gz>=-22&&gz<=4&&Math.abs(gx)<=8)))) return c;
    const zone = sampleZoneAt(wx,wz,this.seed);
    const primaryArchitecture = sampleArchitecture(c.zoneId,gx,gz);
    const secondary = sampleArchitecture(zone.secondary,gx,gz);
    // Interleave structural bays through the same transition band as the light/fog.
    const architecture = hash2i(Math.floor(gx/3),Math.floor(gz/3),this.seed+18221)<zone.blend ? secondary:primaryArchitecture;
    const room = sampleAnomalyRoom(gx,gz,this.seed);
    const sub = sampleSubSpaceAt(wx,wz,this.seed);
    const datum = -Math.min(13,Math.max(0,Math.hypot(wx,wz-ENTRANCE_FRONT_Z)-4)*.055) + upperTierHeight(gx,gz);
    c.occupied = architecture.occupied || architecture.wall;
    c.pierceCeiling = architecture.wall;
    c.widePlatform = architecture.broad && !(sub==='fallen_ramp'&&!nearMainRoute(gx,gz,3));
    c.topY = datum + (nearMainRoute(gx,gz,2) ? 0 : architecture.relief);
    c.ceilingBottomY = architecture.ceiling === null ? null : datum + lerp(architecture.ceiling,secondary.ceiling ?? architecture.ceiling,zone.seamIntensity*.45);
    c.slideBeamBottomY = null;
    c.isDeepTerrace = false;
    c.isBookFloor = c.zoneId === 'pale_birch_vault' && !route && !c.pierceCeiling;
    c.isCatalogCabinet = c.zoneId === 'catalog_well';
    if(nearMainRoute(gx,gz,1)) c.pierceCeiling=false;
    c.hasIronRailing = c.zoneId === 'cathedral_atrium' && !nearMainRoute(gx,gz,2);
    c.hasFluorescentTube = c.zoneId==='fluorescent_void' && mod(gx,6)===3 && mod(gz,8)===2;
    c.hasOpenLatticeTruss = c.zoneId === 'lattice_canopy';
    if(sub==='shaft_well' && mod(gx,24)>8 && mod(gx,24)<15 && mod(gz,24)>8 && mod(gz,24)<15) c.occupied=false;
    if(sub==='overlook_balcony' && mod(gx,24)<5 && mod(gz,24)>14) {c.occupied=true;c.widePlatform=true;c.pierceCeiling=false;}
    // A doorway-free anomaly room is reached from the neighbouring main crown.
    const approach = room && Math.abs(gz-room.gz)<=1 && gx>=room.gx-12 && gx<=room.gx;
    if(room?.inside || approach) {
      c.occupied=true;c.pierceCeiling=false;c.widePlatform=true;c.isBookFloor=false;
      c.topY=datum;c.ceilingBottomY=datum+20;c.hasFluorescentTube=false;
    }
    if(c.zoneId==='tilted_subsidence' && !nearMainRoute(gx,gz,3) && !room?.inside && c.occupied && !c.pierceCeiling && mod(gx,8)===5 && mod(gz,8)===5) c.slideBeamBottomY=c.topY+1.08;
    c.mainRoute = route || Boolean(approach) || Boolean(room?.inside);
    if(c.mainRoute) {
      c.occupied=true;c.pierceCeiling=false;c.widePlatform=true;c.isBookFloor=false;
      c.topY=datum;c.slideBeamBottomY=null;
      c.orientation = mod(gx,24)===0 ? 'Z':'X';
      c.hasIronRailing=false;
    }
    // Keep the entrance's original one-metre cascade, with a broad feathered join.
    const cascadeDistance=Math.max(Math.abs(gx)-8,-22-gz,gz-4,0);
    if(!nearMainRoute(gx,gz,2) && !c.mainRoute && cascadeDistance>0&&cascadeDistance<12) {
      const edge=this.evaluateBaseCell(clamp(gx,-8,8),clamp(gz,-22,4));
      c.topY=lerp(clamp(edge.topY,c.topY-1.2,c.topY+1.2),c.topY,smoothRange(0,12,cascadeDistance));
    }
    // v0.06: replace the universal avenue mask with region-scale connected architecture.
    if(Math.hypot(wx,wz)>48 && !room?.inside && !approach) {
      const region=sampleRegion(gx,gz,this.seed);
      const base=-Math.min(13,Math.max(0,Math.hypot(wx,wz-ENTRANCE_FRONT_Z)-4)*.055);
      c.occupied=region.occupied;c.pierceCeiling=region.wall;
      c.mainRoute=region.route&&(region.family==='hall'?(mod(gx,32)===0||mod(gz,32)===0||mod(gx,128)>=126||mod(gz,128)>=126):(mod(gx,16)===8||mod(gz,16)===8||mod(gx,128)<=1||mod(gz,128)<=1||mod(gx,128)>=126||mod(gz,128)>=126));
      c.widePlatform=region.route;c.topY=base+region.height;
      c.ceilingBottomY=base+region.ceiling;c.slideBeamBottomY=null;
      c.hasIronRailing=false;c.isBookFloor=c.zoneId==='pale_birch_vault'&&region.route;
      c.orientation=region.family==='maze'?(mod(gx,16)>=7&&mod(gx,16)<=9?'Z':'X'):(mod(gx,32)<=1?'Z':'X');
      c.hasOpenLatticeTruss=c.zoneId==='lattice_canopy'&&region.family==='hall';
      if(region.family==='maze'&&region.route&&mod(gx,32)===8&&mod(gz,32)===8&&hash2i(gx,gz,this.seed+26111)>.55) c.slideBeamBottomY=c.topY+1.1;
    }
    if(this.ceilingHolePos.active && Math.abs(wx-this.ceilingHolePos.x)<3.4 && Math.abs(wz-this.ceilingHolePos.z)<3.4) {
      c.ceilingBottomY=null;c.hasOpenLatticeTruss=false;c.hasFluorescentTube=false;
    }
    return c;
  }

  private evaluateBaseCell(gx: number, gz: number): CellSample {
    const wx = gx * GRID_PITCH;
    const wz = FIRST_ROW_Z + gz * GRID_PITCH;

    const inFallHole =
      this.ceilingHolePos.active &&
      Math.abs(wx - this.ceilingHolePos.x) < 3.4 &&
      Math.abs(wz - this.ceilingHolePos.z) < 3.4;

    if (wz > ENTRANCE_FRONT_Z - 0.3 && wz < 10.9 && Math.abs(wx) < 9.7) {
      return {
        occupied: false,
        topY: 0,
        orientation: 'X',
        widePlatform: false,
        pierceCeiling: false,
        ceilingBottomY: null,
        slideBeamBottomY: null,
        hasOpenLatticeTruss: false,
        hasFluorescentTube: false,
        isDeepTerrace: false,
        isBookFloor: false,
        isCatalogCabinet: false,
        hasIronRailing: false,
        zoneId: 'entrance_amber',
        seamIntensity: 0,
      };
    }

    const forwardSteps = -gz;
    const distFromEntrance = Math.hypot(wx, wz - ENTRANCE_FRONT_Z);
    const zoneSample = sampleZoneAt(wx, wz, this.seed);
    const zone = zoneSample.primary;
    const seam = zoneSample.seamIntensity;

    const ceilBottomY = inFallHole ? null : this.computeVariableCeilingY(gx, gz, zone, seam);
    const hasOpenLatticeTruss = !inFallHole && zone === 'lattice_canopy';
    const hasFluorescentTube =
      !inFallHole &&
      ceilBottomY !== null &&
      (zone === 'fluorescent_void' ||
        (zone === 'catalog_well' && Math.abs(gx) % 6 === 1) ||
        (seam > 0.42 && zoneSample.secondary === 'fluorescent_void')) &&
      Math.abs(gx) % 3 === 1 &&
      Math.abs(gz) % 4 === 1;

    // =========================================================================
    // ZONE 1: ENTRANCE STEPPED CASCADE (forwardSteps -4..22, |gx| <= 8)
    // =========================================================================
    if (forwardSteps >= -4 && forwardSteps <= 22 && Math.abs(gx) <= 8) {
      const absGx = Math.abs(gx);
      const macroBaseY = this.sampleMacroElevation(gx, gz, distFromEntrance);
      const zoneBlend = smoothRange(14, 22, forwardSteps);

      if (absGx >= 5 && forwardSteps >= 0) {
        const flankOut = absGx - 5;
        const rawFlankY = clamp(5.2 + flankOut * 1.55 - forwardSteps * 0.54, -7.2, 9.4);
        const flankTopY = lerp(rawFlankY, macroBaseY, zoneBlend);
        const pierce = flankOut >= 2 && forwardSteps < 6;

        return {
          occupied: true,
          topY: flankTopY,
          orientation: 'Z',
          widePlatform: false,
          pierceCeiling: pierce,
          ceilingBottomY: ceilBottomY,
          slideBeamBottomY: null,
          hasOpenLatticeTruss: false,
          hasFluorescentTube: false,
          isDeepTerrace: false,
          isBookFloor: false,
          isCatalogCabinet: false,
          hasIronRailing: false,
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
          slideBeamBottomY: null,
          hasOpenLatticeTruss: false,
          hasFluorescentTube: false,
          isDeepTerrace: false,
          isBookFloor: false,
          isCatalogCabinet: false,
          hasIronRailing: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }

      if (forwardSteps >= 0 && absGx <= 4) {
        const forwardDrop = Math.min(forwardSteps, 15) * 0.45;
        const centerBowl = (4 - absGx) * 0.19 * smoothRange(1, 7, forwardSteps);
        const rawCascadeY = -0.26 - forwardDrop - centerBowl;
        const topY = lerp(rawCascadeY, macroBaseY, zoneBlend);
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
          slideBeamBottomY: null,
          hasOpenLatticeTruss: false,
          hasFluorescentTube: false,
          isDeepTerrace: false,
          isBookFloor: false,
          isCatalogCabinet: false,
          hasIronRailing: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }
    }

    // =========================================================================
    // 9-SECTOR INFINITE LABYRINTH
    // =========================================================================
    const baseY = this.sampleMacroElevation(gx, gz, distFromEntrance);
    const detailHash = hash2i(gx, gz, this.seed + 2029);

    // 1. Walkable Intersecting Ridge & Hub Network (with Slide-Beams & Wallrun Chasms!)
    const network = this.evaluateWalkableRidgeNetwork(gx, gz);
    if (network.onRidge) {
      const isPortalCrossing =
        (zone === 'enclosed_portals' || seam > 0.35) &&
        ((network.axis === 'Z' && Math.abs(gz) % 14 === 0) ||
          (network.axis === 'X' && Math.abs(gx) % 14 === 0));

      const walkY = baseY + (network.isWideHub ? 0.0 : (detailHash - 0.5) * 0.16);
      const portalLintelY = isPortalCrossing ? walkY + 5.0 : ceilBottomY;

      // Low sagging bookcase lintel (~1.08m clearance!) across avenues in 'tilted_subsidence' & seams -> Sprint-Slide!
      const hasSlideBeam =
        !inFallHole &&
        !network.isIntentionalJumpGap &&
        !isPortalCrossing &&
        (zone === 'tilted_subsidence' || (zone === 'enclosed_portals' && detailHash > 0.86) || seam > 0.55) &&
        ((network.axis === 'Z' && Math.abs(gz) % 13 === 7) ||
          (network.axis === 'X' && Math.abs(gx) % 13 === 7));

      // In Zone 6 ('pale_birch_vault', Photo 8!), wide avenue plazas have FLUSH BOOK-SPINE FLOORS!
      const isBookFloor = zone === 'pale_birch_vault' && network.isWideHub;
      // In Zone 7 ('cathedral_atrium', Photo 7!), narrow gallery ridges carry dark wrought-iron railings!
      const hasRailing = zone === 'cathedral_atrium' && !network.isWideHub && !network.isIntentionalJumpGap;

      return {
        occupied: !network.isIntentionalJumpGap,
        topY: walkY,
        orientation: network.axis,
        widePlatform: network.isWideHub,
        pierceCeiling: false,
        ceilingBottomY: inFallHole ? null : portalLintelY,
        slideBeamBottomY: hasSlideBeam ? walkY + 1.08 : null,
        hasOpenLatticeTruss,
        hasFluorescentTube,
        isDeepTerrace: false,
        isBookFloor,
        isCatalogCabinet: zone === 'catalog_well',
        hasIronRailing: hasRailing,
        zoneId: zone,
        seamIntensity: seam,
      };
    }

    // 2. Stepped Climbable Towers (built for Vertical Wallrun -> Mantle!)
    const towerPeriod = 24;
    const tx = Math.floor(gx / towerPeriod);
    const tz = Math.floor(gz / towerPeriod);
    const towerRoll = hash2i(tx, tz, this.seed + 4409);
    if (distFromEntrance > 46 && towerRoll < 0.48) {
      const peakGx = tx * towerPeriod + 6 + Math.floor(hash2i(tx, tz, this.seed + 4421) * 12);
      const peakGz = tz * towerPeriod + 6 + Math.floor(hash2i(tx, tz, this.seed + 4447) * 12);
      const cheb = Math.max(Math.abs(gx - peakGx), Math.abs(gz - peakGz));
      if (cheb <= 2) {
        const peakBase = this.sampleMacroElevation(peakGx, peakGz, distFromEntrance);
        const tier = 2 - cheb;
        // 1.38m per tier -> showcases Vertical Wallrun (2-3 steps up the face) into Mantle!
        const stepTopY = peakBase + 1.10 + tier * 1.38;
        const safeCeil = ceilBottomY !== null ? Math.max(ceilBottomY, stepTopY + 5.2) : null;
        return {
          occupied: true,
          topY: stepTopY,
          orientation: cheb % 2 === 0 ? 'Z' : 'X',
          widePlatform: cheb === 0,
          pierceCeiling: false,
          ceilingBottomY: inFallHole ? null : safeCeil,
          slideBeamBottomY: null,
          hasOpenLatticeTruss,
          hasFluorescentTube,
          isDeepTerrace: false,
          isBookFloor: zone === 'pale_birch_vault' && cheb === 0,
          isCatalogCabinet: zone === 'catalog_well',
          hasIronRailing: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }
    }

    const blockOrient: 'X' | 'Z' =
      fbm2D(Math.floor(gx / 7) * 0.45, Math.floor(gz / 7) * 0.45, this.seed + 313, 2) > 0.5
        ? 'Z'
        : 'X';

    // =========================================================================
    // ZONE 6: PALE BIRCH VAULT & BOOK-FLOOR PLAZAS (Reference Photo 8!)
    // =========================================================================
    if (zone === 'pale_birch_vault') {
      // Strict orthogonal geometric monoliths + wide recessed Book-Floor plazas!
      const modX = ((gx % 10) + 10) % 10;
      const modZ = ((gz % 10) + 10) % 10;

      // Monolithic pale-birch columns piercing straight into the coffered book ceiling!
      if ((modX === 0 || modX === 9) && modZ >= 2 && modZ <= 7) {
        return {
          occupied: true,
          topY: UPPER_VOID_TOP_Y,
          orientation: 'Z',
          widePlatform: false,
          pierceCeiling: true,
          ceilingBottomY: null,
          slideBeamBottomY: null,
          hasOpenLatticeTruss: false,
          hasFluorescentTube: false,
          isDeepTerrace: false,
          isBookFloor: false,
          isCatalogCabinet: false,
          hasIronRailing: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }

      // Surreal wide Book-Floor Plaza (3x5 cells) surrounded by 1m chasm slots!
      if (modX >= 3 && modX <= 6 && modZ >= 2 && modZ <= 7) {
        return {
          occupied: true,
          topY: baseY,
          orientation: 'Z',
          widePlatform: true,
          pierceCeiling: false,
          ceilingBottomY: ceilBottomY,
          slideBeamBottomY: null,
          hasOpenLatticeTruss: false,
          hasFluorescentTube: false,
          isDeepTerrace: false,
          isBookFloor: true,
          isCatalogCabinet: false,
          hasIronRailing: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }

      return {
        occupied: detailHash > 0.35,
        topY: baseY + (detailHash > 0.72 ? 2.4 : 0.0),
        orientation: modZ < 5 ? 'Z' : 'X',
        widePlatform: false,
        pierceCeiling: false,
        ceilingBottomY: ceilBottomY,
        slideBeamBottomY: null,
        hasOpenLatticeTruss: false,
        hasFluorescentTube: false,
        isDeepTerrace: false,
        isBookFloor: false,
        isCatalogCabinet: false,
        hasIronRailing: false,
        zoneId: zone,
        seamIntensity: seam,
      };
    }

    // =========================================================================
    // ZONE 7: CATHEDRAL ATRIUM — STEPPED PILLARS, IRON RAILINGS & PLAQUES (Photo 7!)
    // =========================================================================
    if (zone === 'cathedral_atrium') {
      const localX = ((gx % 12) + 12) % 12;
      const localZ = ((gz % 12) + 12) % 12;

      // Towering side cathedral walls framing the atrium
      if (localX === 0 || localX === 11) {
        return {
          occupied: true,
          topY: UPPER_VOID_TOP_Y,
          orientation: 'Z',
          widePlatform: true,
          pierceCeiling: true,
          ceilingBottomY: null,
          slideBeamBottomY: null,
          hasOpenLatticeTruss: false,
          hasFluorescentTube: false,
          isDeepTerrace: false,
          isBookFloor: false,
          isCatalogCabinet: false,
          hasIronRailing: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }

      // Narrow weathered stone wall-gallery ledges (localX === 1 or 10) with dark wrought-iron railings!
      if ((localX === 1 || localX === 10) && localZ % 9 !== 0) {
        return {
          occupied: true,
          topY: baseY + 0.4,
          orientation: 'Z',
          widePlatform: false,
          pierceCeiling: false,
          ceilingBottomY: ceilBottomY,
          slideBeamBottomY: null,
          hasOpenLatticeTruss: false,
          hasFluorescentTube: false,
          isDeepTerrace: true,
          isBookFloor: false,
          isCatalogCabinet: false,
          hasIronRailing: true,
          zoneId: zone,
          seamIntensity: seam,
        };
      }

      // Iconic central rhythmic stepped bookcase pillars ascending through the atrium (exact centerpiece of Photo 7!)
      if (localX === 5 || localX === 6) {
        const stairWave = Math.sin(gz * 0.22) * 2.2;
        return {
          occupied: Math.abs(gz) % 3 !== 0, // 1.9m rhythmic pillar gaps!
          topY: baseY + stairWave + (localX === 6 ? 0.48 : 0.0),
          orientation: 'Z',
          widePlatform: false,
          pierceCeiling: false,
          ceilingBottomY: ceilBottomY,
          slideBeamBottomY: null,
          hasOpenLatticeTruss: false,
          hasFluorescentTube: false,
          isDeepTerrace: false,
          isBookFloor: false,
          isCatalogCabinet: false,
          hasIronRailing: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }

      return {
        occupied: false,
        topY: baseY,
        orientation: 'Z',
        widePlatform: false,
        pierceCeiling: false,
        ceilingBottomY: ceilBottomY,
        slideBeamBottomY: null,
        hasOpenLatticeTruss: false,
        hasFluorescentTube: false,
        isDeepTerrace: false,
        isBookFloor: false,
        isCatalogCabinet: false,
        hasIronRailing: false,
        zoneId: zone,
        seamIntensity: seam,
      };
    }

    // =========================================================================
    // ZONE 8: TILTED SUBSIDENCE — MIRROR'S EDGE WALLRUN CHASMS & SLIDE BEAMS!
    // =========================================================================
    if (zone === 'tilted_subsidence') {
      const laneX = ((gx % 8) + 8) % 8;
      // Sheer 18m wallrun walls at laneX === 0 and laneX === 4 flanking 2.85m..3.8m chasms!
      if ((laneX === 0 || laneX === 4) && Math.abs(gz) % 10 < 8) {
        return {
          occupied: true,
          topY: baseY + 14.5,
          orientation: 'Z',
          widePlatform: false,
          pierceCeiling: detailHash > 0.65,
          ceilingBottomY: ceilBottomY,
          slideBeamBottomY: null,
          hasOpenLatticeTruss: false,
          hasFluorescentTube: false,
          isDeepTerrace: false,
          isBookFloor: false,
          isCatalogCabinet: false,
          hasIronRailing: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }

      // Alternating launch/landing platforms along the wallrun lanes!
      const isPad = (laneX === 1 || laneX === 3 || laneX === 6) && Math.abs(gz % 7) <= 2;
      const hasSlide = isPad && Math.abs(gz % 7) === 1 && detailHash > 0.45;
      return {
        occupied: isPad,
        topY: baseY + (laneX === 6 ? 0.6 : 0.0),
        orientation: 'Z',
        widePlatform: laneX === 6,
        pierceCeiling: false,
        ceilingBottomY: ceilBottomY,
        slideBeamBottomY: hasSlide ? baseY + (laneX === 6 ? 0.6 : 0.0) + 1.08 : null,
        hasOpenLatticeTruss: false,
        hasFluorescentTube: false,
        isDeepTerrace: false,
        isBookFloor: false,
        isCatalogCabinet: false,
        hasIronRailing: false,
        zoneId: zone,
        seamIntensity: seam,
      };
    }

    // =========================================================================
    // ZONE 9: CARD-CATALOG WELL ("Картотечный Колодец")
    // =========================================================================
    if (zone === 'catalog_well') {
      const wellX = ((gx % 9) + 9) % 9;
      const wellZ = ((gz % 9) + 9) % 9;
      // Towering square archival catalog funnel walls with open corner gaps
      if ((wellX === 0 || wellZ === 0) && !(wellX === 0 && wellZ === 4) && !(wellZ === 0 && wellX === 4)) {
        return {
          occupied: true,
          topY: detailHash > 0.4 ? UPPER_VOID_TOP_Y : baseY + 11.0 + detailHash * 8.0,
          orientation: wellX === 0 ? 'Z' : 'X',
          widePlatform: false,
          pierceCeiling: detailHash > 0.4,
          ceilingBottomY: detailHash > 0.4 ? null : ceilBottomY,
          slideBeamBottomY: null,
          hasOpenLatticeTruss: false,
          hasFluorescentTube,
          isDeepTerrace: false,
          isBookFloor: false,
          isCatalogCabinet: true,
          hasIronRailing: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }

      // Staggered catalog island blocks inside the well
      const occ = detailHash > 0.30;
      return {
        occupied: occ,
        topY: baseY + Math.floor(detailHash * 4) * 0.55 - 0.6,
        orientation: blockOrient,
        widePlatform: detailHash > 0.72,
        pierceCeiling: false,
        ceilingBottomY: ceilBottomY,
        slideBeamBottomY: null,
        hasOpenLatticeTruss: false,
        hasFluorescentTube,
        isDeepTerrace: false,
        isBookFloor: false,
        isCatalogCabinet: true,
        hasIronRailing: false,
        zoneId: zone,
        seamIntensity: seam,
      };
    }

    // =========================================================================
    // ZONES 2, 3, 4, 5 (Photos 4, 2, 3, 5)
    // =========================================================================
    if (zone === 'enclosed_portals') {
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
          slideBeamBottomY: null,
          hasOpenLatticeTruss: false,
          hasFluorescentTube: false,
          isDeepTerrace: false,
          isBookFloor: false,
          isCatalogCabinet: false,
          hasIronRailing: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }

      const occupied = detailHash > 0.22;
      const wallStep = detailHash > 0.68 ? 3.2 + (detailHash - 0.68) * 18.0 : (detailHash - 0.35) * 1.4;
      return {
        occupied,
        topY: baseY + wallStep,
        orientation: blockOrient,
        widePlatform: detailHash > 0.54 && detailHash <= 0.68,
        pierceCeiling: detailHash > 0.93,
        ceilingBottomY: ceilBottomY,
        slideBeamBottomY: null,
        hasOpenLatticeTruss: false,
        hasFluorescentTube: false,
        isDeepTerrace: false,
        isBookFloor: false,
        isCatalogCabinet: false,
        hasIronRailing: false,
        zoneId: zone,
        seamIntensity: seam,
      };
    }

    if (zone === 'lattice_canopy') {
      const isTowerBlade = Math.abs(gx) % 9 === 4 && Math.abs(gz) % 11 < 8;
      if (isTowerBlade) {
        return {
          occupied: true,
          topY: UPPER_VOID_TOP_Y,
          orientation: 'Z',
          widePlatform: false,
          pierceCeiling: true,
          ceilingBottomY: null,
          slideBeamBottomY: null,
          hasOpenLatticeTruss: true,
          hasFluorescentTube: false,
          isDeepTerrace: false,
          isBookFloor: false,
          isCatalogCabinet: false,
          hasIronRailing: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }

      const breakCut = Math.abs(gz) % 13 === 0 && detailHash < 0.65;
      return {
        occupied: !breakCut && detailHash > 0.14,
        topY: baseY + (Math.abs(gx) % 4 === 0 ? 0.35 : 0.0),
        orientation: 'Z',
        widePlatform: Math.abs(gx) % 5 === 2 && !breakCut,
        pierceCeiling: false,
        ceilingBottomY: ceilBottomY,
        slideBeamBottomY: null,
        hasOpenLatticeTruss: true,
        hasFluorescentTube: false,
        isDeepTerrace: false,
        isBookFloor: false,
        isCatalogCabinet: false,
        hasIronRailing: false,
        zoneId: zone,
        seamIntensity: seam,
      };
    }

    if (zone === 'vertigo_canyon') {
      const canyonWave = Math.sin(gz * 0.09 + (this.seed % 17)) * 3.5;
      const localCanyonDist = Math.abs(((gx - canyonWave + 4000) % 10) - 5);

      if (localCanyonDist >= 3.1) {
        const wallH = baseY + 14.0 + detailHash * 16.0;
        const pierces = detailHash > 0.45;
        return {
          occupied: true,
          topY: pierces ? UPPER_VOID_TOP_Y : wallH,
          orientation: 'Z',
          widePlatform: true,
          pierceCeiling: pierces,
          ceilingBottomY: pierces ? null : ceilBottomY,
          slideBeamBottomY: null,
          hasOpenLatticeTruss: false,
          hasFluorescentTube: false,
          isDeepTerrace: false,
          isBookFloor: false,
          isCatalogCabinet: false,
          hasIronRailing: false,
          zoneId: zone,
          seamIntensity: seam,
        };
      }

      const isRibbon = Math.abs(localCanyonDist - 1.1) < 0.75;
      return {
        occupied: isRibbon && detailHash > 0.10,
        topY: baseY + Math.sin(gz * 0.18 + gx * 0.4) * 0.65,
        orientation: 'Z',
        widePlatform: false,
        pierceCeiling: false,
        ceilingBottomY: ceilBottomY,
        slideBeamBottomY: null,
        hasOpenLatticeTruss: false,
        hasFluorescentTube: false,
        isDeepTerrace: false,
        isBookFloor: false,
        isCatalogCabinet: false,
        hasIronRailing: false,
        zoneId: zone,
        seamIntensity: seam,
      };
    }

    // Zone 5 ('fluorescent_void')
    const mazeCell = ((Math.abs(gx * 3 + gz * 5) % 7) !== 0) && detailHash > 0.20;
    const isTallDarkTower = detailHash > 0.89;
    return {
      occupied: mazeCell,
      topY: isTallDarkTower ? baseY + 6.5 + detailHash * 8.0 : baseY + (detailHash - 0.5) * 0.45,
      orientation: blockOrient,
      widePlatform: !isTallDarkTower && detailHash > 0.56 && detailHash < 0.78,
      pierceCeiling: detailHash > 0.965,
      ceilingBottomY: ceilBottomY,
      slideBeamBottomY: null,
      hasOpenLatticeTruss: false,
      hasFluorescentTube,
      isDeepTerrace: false,
      isBookFloor: false,
      isCatalogCabinet: false,
      hasIronRailing: false,
      zoneId: zone,
      seamIntensity: seam,
    };
  }

  private computeVariableCeilingY(
    gx: number,
    gz: number,
    zone: ZoneId,
    seamIntensity: number
  ): number | null {
    const macroNoise = fbm2D(gx * 0.08, gz * 0.08, this.seed + 7717, 3);
    const cellStep = hash2i(Math.floor(gx / 2), Math.floor(gz / 2), this.seed + 7753);
    const seamJagged = seamIntensity > 0.3 ? (cellStep - 0.5) * 5.2 * seamIntensity : 0;

    if (zone === 'monolith_collapse') return 24 + Math.floor(macroNoise * 5) * 2;
    if (zone === 'paper_bindery') return 13 + Math.floor(cellStep * 4);
    if (zone === 'reading_amphitheater') return 18 + macroNoise * 6;
    if (zone === 'lattice_canopy') {
      if (cellStep < 0.72) return null;
      return 12.5 + cellStep * 5.5 + seamJagged;
    }
    if (zone === 'fluorescent_void') {
      if (macroNoise < 0.28) return null;
      return clamp(6.4 + macroNoise * 5.8 + (cellStep - 0.5) * 2.6 + seamJagged, 5.6, 15.0);
    }
    if (zone === 'pale_birch_vault') {
      // Photo 8: Crisp high orthogonal coffered book ceiling (~11.5m..14.5m) with occasional stepped bays
      return 11.4 + Math.floor(macroNoise * 3) * 1.05 + seamJagged;
    }
    if (zone === 'cathedral_atrium') {
      // Photo 7: Soaring vaulted book-and-timber ceiling (+18m..+28m) with light-slit openings
      if (Math.abs(gx % 12) === 6 && macroNoise > 0.55) return null;
      return 18.0 + macroNoise * 9.5 + seamJagged;
    }
    if (zone === 'tilted_subsidence') {
      return 9.2 + macroNoise * 6.5 + (gx % 5) * 0.55 + seamJagged;
    }
    if (zone === 'catalog_well') {
      if (macroNoise < 0.22) return null;
      return 8.5 + macroNoise * 7.5 + seamJagged;
    }
    if (zone === 'vertigo_canyon') {
      if (macroNoise > 0.62) return null;
      return 14.5 + macroNoise * 12.0 + cellStep * 3.5 + seamJagged;
    }
    if (zone === 'enclosed_portals') {
      if (macroNoise > 0.82 && cellStep > 0.7) return null;
      return 8.6 + macroNoise * 5.2 + Math.floor(cellStep * 3) * 0.95 + seamJagged;
    }
    return 9.8 + macroNoise * 2.6 + Math.floor(cellStep * 3) * 0.55;
  }

  private evaluateWalkableRidgeNetwork(
    gx: number,
    gz: number
  ): {
    onRidge: boolean;
    axis: 'X' | 'Z';
    isWideHub: boolean;
    isIntentionalJumpGap: boolean;
  } {
    const forwardSteps = -gz;

    const zBand = Math.round(gx / 14);
    const zWave =
      Math.sin(gz * 0.055 + zBand * 1.7 + (this.seed % 13)) * 1.9 +
      Math.cos(gz * 0.028 - zBand * 0.9) * 1.1;
    const targetGx =
      zBand === 0 && forwardSteps < 28
        ? smoothRange(18, 28, forwardSteps) * zWave
        : zBand * 14 + zWave;

    const distZAxis = Math.abs(gx - targetGx);

    const xBand = Math.round((gz + 18) / 15);
    const xWave =
      Math.sin(gx * 0.052 + xBand * 2.1) * 1.8 +
      Math.cos(gx * 0.026 + xBand) * 1.0;
    const targetGz = -18 + xBand * 15 + xWave;

    const distXAxis = Math.abs(gz - targetGz);

    if (distZAxis <= 1.45 && distXAxis <= 1.45) {
      return {
        onRidge: true,
        axis: 'Z',
        isWideHub: true,
        isIntentionalJumpGap: false,
      };
    }

    const wideAlongZ = distZAxis <= 1.35 && Math.abs(gz % 11) <= 2;
    const wideAlongX = distXAxis <= 1.35 && Math.abs(gx % 11) <= 2;

    if (distZAxis <= 0.82 || wideAlongZ) {
      const h = hash2i(zBand, gz, this.seed + 557);
      const jumpGap = !wideAlongZ && forwardSteps > 22 && Math.abs(gz) % 9 === 4 && h < 0.62;
      return {
        onRidge: true,
        axis: 'Z',
        isWideHub: wideAlongZ,
        isIntentionalJumpGap: jumpGap,
      };
    }

    if (distXAxis <= 0.82 || wideAlongX) {
      const h = hash2i(gx, xBand, this.seed + 571);
      const jumpGap = !wideAlongX && Math.abs(gx) % 9 === 4 && h < 0.62;
      return {
        onRidge: true,
        axis: 'X',
        isWideHub: wideAlongX,
        isIntentionalJumpGap: jumpGap,
      };
    }

    return {
      onRidge: false,
      axis: 'Z',
      isWideHub: false,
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

  public update(
    playerPos: THREE.Vector3,
    camForward: THREE.Vector3,
    camRight: THREE.Vector3,
    dt: number,
    time: number,
    active = true
  ): void {
    if(active) {
      this.updatePresence(dt,playerPos,camForward,camRight);
      this.updateDisturbances(dt,playerPos);
      if(this.coopRole!=='guest') this.updateLooseObjects(dt, playerPos, camRight);
    }
    const centerCx = Math.floor(playerPos.x / CHUNK_SIZE);
    const centerCz = Math.floor((playerPos.z - FIRST_ROW_Z) / CHUNK_SIZE);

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

    if(this.coopRole==='host'&&this.remotePlayerPos) {
      const rcx=Math.floor(this.remotePlayerPos.x/CHUNK_SIZE),rcz=Math.floor((this.remotePlayerPos.z-FIRST_ROW_Z)/CHUNK_SIZE);
      for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++) {
        const cx=rcx+dx,cz=rcz+dz,key=`${cx},${cz}`;
        if(!neededNear.has(key)&&!this.nearChunks.has(key)) missingCoords.push({cx,cz,d2:dx*dx+dz*dz});
        neededNear.add(key);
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

    if(active) this.updateLightsShiftsAndShadows(playerPos, camForward, camRight, dt, time);
  }

  public preloadAround(pos: THREE.Vector3): void {
    const fwd = new THREE.Vector3(0, 0, -1);
    const right = new THREE.Vector3(1, 0, 0);
    for (let pass = 0; pass < 25; pass++) {
      this.update(pos, fwd, right, 0.016, 0, false);
    }
  }

  public resetWithNewSeed(newSeed: number): void {
    for (const b of this.projectiles) this.scene.remove(b.mesh);
    this.projectiles = [];
    this.returnThrows = [];
    this.brokenLedges?.clear();
    this.mutableJournal?.clear();
    for(const d of this.disturbances??[])this.scene.remove(d.group);
    this.disturbances=[];
    this.presenceDirector = new PresenceDirector();
    this.presencePreviousPos = null;
    this.visitedPresenceSites.clear();
    for(const v of this.visualPresences) this.scene.remove(v.mesh);
    this.visualPresences=[];
    this.orbitStep=null;
    this.seed = newSeed;
    this.setCeilingBreakthroughHole(false);
    this.shadowActive = false;
    this.shadowGroup.visible = false;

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

  private spatialMaterials:Map<SpaceMaterial,THREE.Material>|null=null;
  private getSpatialMaterial(kind:SpaceMaterial):THREE.Material {
    if(!this.spatialMaterials) {
      const pale=new THREE.MeshStandardMaterial({color:0xb9b3a2,map:this.textures.bookcase.map,normalMap:this.textures.bookcase.normalMap,roughness:1});
      applyLiminalAtmosphere(pale,this.atmosphere,'bookcase','books');
      const paper=new THREE.MeshStandardMaterial({color:0xc8c2b4,map:this.textures.paperEdges.map,normalMap:this.textures.paperEdges.normalMap,roughness:1});applyLiminalAtmosphere(paper,this.atmosphere,'paper','spatial-paper');
      this.spatialMaterials=new Map<SpaceMaterial,THREE.Material>([['book',this.bookcaseMat],['stone',this.marbleOpaqueMat],['wood',this.woodMat],['paper',paper],['iron',this.ironMat],['catalog',this.catalogMat],['pale',pale],['light',this.tubeSteadyMat],['sheet',this.paperMat]]);
    }
    return this.spatialMaterials.get(kind)!;
  }
  private buildSpatialGroup(minX:number,maxX:number,minZ:number,maxZ:number,physical:boolean):{group:THREE.Group;colliders:AABBCollider[];flickers:FlickeringFixture[]} {
    const group=new THREE.Group(),colliders:AABBCollider[]=[],flickers:FlickeringFixture[]=[];
    const batches=new Map<SpaceMaterial,Array<{x:number;y:number;z:number;w:number;h:number;d:number}>>();
    for(const layout of spacesInBounds(minX,maxX,minZ,maxZ,this.seed))for(const v of layout.volumes) {
      const ax=Math.max(minX,v.x-v.w/2),bx=Math.min(maxX,v.x+v.w/2),az=Math.max(minZ,v.z-v.d/2),bz=Math.min(maxZ,v.z+v.d/2);
      if(bx-ax<.001||bz-az<.001)continue;
      if(v.role==='roof'&&this.ceilingHolePos.active&&ax<this.ceilingHolePos.x+3.4&&bx>this.ceilingHolePos.x-3.4&&az<this.ceilingHolePos.z+3.4&&bz>this.ceilingHolePos.z-3.4)continue;
      const part={x:(ax+bx)/2,y:v.y,z:(az+bz)/2,w:bx-ax,h:v.h,d:bz-az};
      if(physical&&v.role==='fragile') {
        // Own a small ledge once; do not split its lifetime across chunk borders.
        if(v.x<minX||v.x>=maxX||v.z<minZ||v.z>=maxZ)continue;
        const mesh=new THREE.Mesh(this.centerBoxGeo,this.woodMat);mesh.position.set(v.x,v.y,v.z);mesh.scale.set(v.w,v.h,v.d);group.add(mesh);
        const col:AABBCollider={minX:v.x-v.w/2,maxX:v.x+v.w/2,minY:v.y-v.h/2,maxY:v.y+v.h/2,minZ:v.z-v.d/2,maxZ:v.z+v.d/2,surface:'wood',climbable:true};
        const fallen=this.brokenLedges.has(`${col.minX},${col.minZ}`);mesh.visible=!fallen;
        if(!fallen){colliders.push(col);this.insertColliderIntoGrid(col);}
        this.fragile.push({mesh,col,timer:fallen?0:-1,fallen,homeY:col.maxY});continue;
      }
      if(!physical&&(v.role==='furniture'||v.role==='fragile'||v.role==='curtain'))continue;
      if(v.material==='sheet') {
        const mesh=new THREE.Mesh(this.paperSheetGeo,this.paperMat);mesh.position.set(part.x,part.y,part.z);mesh.scale.set(part.w/1.2,part.h/2.1,1);group.add(mesh);continue;
      }
      const list=batches.get(v.material)??[];list.push(part);batches.set(v.material,list);
      if(physical&&v.solid){const col:AABBCollider={minX:ax,maxX:bx,minY:v.y-v.h/2,maxY:v.y+v.h/2,minZ:az,maxZ:bz,surface:v.material==='stone'?'marble':'wood',climbable:true,procedural:true};colliders.push(col);this.insertColliderIntoGrid(col);}
      if(physical&&v.material==='light') {
        const tube=new THREE.Mesh(this.centerBoxGeo,this.tubeSteadyMat);tube.position.set(part.x,part.y,part.z);tube.scale.set(part.w,part.h,part.d);group.add(tube);
        const halo=new THREE.Sprite(new THREE.SpriteMaterial({map:this.textures.glowSprite,color:0xc2d4df,transparent:true,opacity:.1,depthWrite:false}));halo.position.copy(tube.position);halo.scale.set(1.2,.6,1);group.add(halo);
        flickers.push({pos:tube.position.clone(),tubeMesh:tube,halo,phase:v.x+v.z,brokenSeverity:0,currentBrightness:1,switchedOffBehind:false,seenLit:false});
      }
    }
    const dummy=new THREE.Object3D();
    for(const [kind,parts]of batches)for(const offset of [0,-96]) {
      const source=this.getSpatialMaterial(kind),owned=!physical||offset!==0,material=owned?source.clone():source;
      if(owned){material.onBeforeCompile=(shader,renderer)=>{
        source.onBeforeCompile(shader,renderer);
        if(offset){shader.fragmentShader=shader.fragmentShader.replace('( -10.5 - vLimWorldPos.y )','( -10.5 - (vLimWorldPos.y+96.0) )').replace(/float deepVoidFactor =[^;]*;/,'float deepVoidFactor = 0.0;');}
      };material.customProgramCacheKey=()=>source.customProgramCacheKey()+`_periodic_${offset}`;}
      if(!physical){material.polygonOffset=true;material.polygonOffsetFactor=1;material.polygonOffsetUnits=1;}
      const mesh=new THREE.InstancedMesh(this.centerBoxGeo,material,parts.length);mesh.userData.ownsMaterial=owned;
      parts.forEach((p,i)=>{dummy.position.set(p.x,p.y+offset,p.z);dummy.rotation.set(0,0,0);dummy.scale.set(p.w,p.h,p.d);dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix);});
      mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();group.add(mesh);
    }
    this.scene.add(group);return {group,colliders,flickers};
  }
  private buildSpatialChunk(cx:number,cz:number):NearChunkData {
    const {group,colliders,flickers}=this.buildSpatialGroup(cx*CHUNK_SIZE,(cx+1)*CHUNK_SIZE,FIRST_ROW_Z+cz*CHUNK_SIZE,FIRST_ROW_Z+(cz+1)*CHUNK_SIZE,true);
    return {key:`${cx},${cz}`,cx,cz,group,colliders,flickers,mutables:[],plaques:[],whispers:[]};
  }

  private buildNearChunk(cx:number,cz:number):NearChunkData {
    return this.buildSpatialChunk(cx,cz);
  }
  private buildNearChunkLegacy(cx: number, cz: number): NearChunkData {
    const key = `${cx},${cz}`;
    const group = new THREE.Group();
    const colliders: AABBCollider[] = [];
    const flickers: FlickeringFixture[] = [];
    const mutables: MutableWallShift[] = [];
    const plaques: SwayingPlaque[] = [];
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
    const slideBeams: Array<{ wx: number; wz: number; bottomY: number; axis: 'X' | 'Z' }> = [];
    const marbleCells: Array<{ wx: number; wz: number; topY: number; hasRailing: boolean }> = [];
    const bookFloorCells: Array<{ wx: number; wz: number; topY: number }> = [];
    let hasAnyLatticeTruss = false;
    let hasAtriumZone = false;

    for (let lz = 0; lz < CHUNK_CELLS; lz++) {
      for (let lx = 0; lx < CHUNK_CELLS; lx++) {
        const c = grid[lz][lx];
        if (c.hasOpenLatticeTruss) hasAnyLatticeTruss = true;
        if (c.zoneId === 'cathedral_atrium') hasAtriumZone = true;

        const gx = startGx + lx;
        const gz = startGz + lz;
        const wx = gx * GRID_PITCH;
        const wz = FIRST_ROW_Z + gz * GRID_PITCH;

        if (c.slideBeamBottomY !== null) {
          slideBeams.push({ wx, wz, bottomY: c.slideBeamBottomY, axis: c.orientation });
        }

        // Hanging 3D Ceiling Blocks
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
          const wx0 = wx + ((cRun - 1) * GRID_PITCH) * 0.5;
          ceilingBlocks.push({
            cx: wx0,
            cz: wz,
            sx:
              c.zoneId === 'fluorescent_void'
                ? (cRun - 1) * GRID_PITCH + SHELF_WIDTH * 1.15
                : cRun * GRID_PITCH + 0.04,
            sz: c.zoneId === 'fluorescent_void' ? GRID_PITCH * 0.92 : GRID_PITCH + 0.04,
            bottomY: c.ceilingBottomY,
            hasFluorescent: c.hasFluorescentTube,
            orientation: gx % 2 === 0 ? 'Z' : 'X',
          });
        }

        if (consumed[lz][lx] || !c.occupied) continue;

        if (c.isDeepTerrace) {
          consumed[lz][lx] = true;
          marbleCells.push({ wx, wz, topY: c.topY, hasRailing: c.hasIronRailing });
          continue;
        }

        if (c.isBookFloor) {
          consumed[lz][lx] = true;
          bookFloorCells.push({ wx, wz, topY: c.topY });
          continue;
        }

        const crossWidth = c.mainRoute ? ROUTE_WIDTH : c.widePlatform ? GRID_PITCH + 0.03 : SHELF_WIDTH;
        let runLen = 1;

        if (c.orientation === 'X') {
          while (lx + runLen < CHUNK_CELLS && runLen < 6) {
            const next = grid[lz][lx + runLen];
            if (
              !consumed[lz][lx + runLen] &&
              next.occupied &&
              !next.isDeepTerrace &&
              !next.isBookFloor &&
              next.orientation === 'X' &&
              next.widePlatform === c.widePlatform &&
              next.mainRoute === c.mainRoute &&
              next.pierceCeiling === c.pierceCeiling &&
              next.isCatalogCabinet === c.isCatalogCabinet &&
              Math.abs(next.topY - c.topY) < (c.mainRoute ? 0.00001 : 0.09)
            ) {
              consumed[lz][lx + runLen] = true;
              runLen++;
            } else {
              break;
            }
          }
          consumed[lz][lx] = true;
          const nextCellAlong = this.evaluateGridCell(gx + runLen, gz);
          const prevCellAlong = this.evaluateGridCell(gx - 1, gz);
          const padStart =
            prevCellAlong.occupied && Math.abs(prevCellAlong.topY - c.topY) < 0.32
              ? CHASM_GAP * 0.51
              : 0;
          const padEnd =
            nextCellAlong.occupied && Math.abs(nextCellAlong.topY - c.topY) < 0.32
              ? CHASM_GAP * 0.51
              : 0;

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
            zoneId: c.zoneId,
            isCatalog: c.isCatalogCabinet,
            hasIronRailing: c.hasIronRailing,
          });
        } else {
          while (lz + runLen < CHUNK_CELLS && runLen < 6) {
            const next = grid[lz + runLen][lx];
            if (
              !consumed[lz + runLen][lx] &&
              next.occupied &&
              !next.isDeepTerrace &&
              !next.isBookFloor &&
              next.orientation === 'Z' &&
              next.widePlatform === c.widePlatform &&
              next.mainRoute === c.mainRoute &&
              next.pierceCeiling === c.pierceCeiling &&
              next.isCatalogCabinet === c.isCatalogCabinet &&
              Math.abs(next.topY - c.topY) < (c.mainRoute ? 0.00001 : 0.09)
            ) {
              consumed[lz + runLen][lx] = true;
              runLen++;
            } else {
              break;
            }
          }
          consumed[lz][lx] = true;
          const nextCellAlong = this.evaluateGridCell(gx, gz + runLen);
          const prevCellAlong = this.evaluateGridCell(gx, gz - 1);
          const padStart =
            prevCellAlong.occupied && Math.abs(prevCellAlong.topY - c.topY) < 0.32
              ? CHASM_GAP * 0.51
              : 0;
          const padEnd =
            nextCellAlong.occupied && Math.abs(nextCellAlong.topY - c.topY) < 0.32
              ? CHASM_GAP * 0.51
              : 0;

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
            zoneId: c.zoneId,
            isCatalog: c.isCatalogCabinet,
            hasIronRailing: c.hasIronRailing,
          });
        }
      }
    }

    const dummy = new THREE.Object3D();

    // 2. Build Bookcase & Card-Catalog Segments + Protruding Drawers + Railings + Mutable Behind-Back Walls!
    if (segments.length > 0) {
      const stdSegs = segments.filter((s) => !s.isCatalog);
      const catSegs = segments.filter((s) => s.isCatalog);
      const walkableSegs = segments.filter((s) => !s.pierceCeiling);

      const addBodyInstances = (list: LowerSegment[], mat: THREE.Material) => {
        if (list.length === 0) return;
        const m = new THREE.InstancedMesh(this.topAlignedBoxGeo, mat, list.length);
        list.forEach((seg, idx) => {
          const bodyTop = seg.pierceCeiling ? UPPER_VOID_TOP_Y : seg.topY - 0.13;
          const bodyH = seg.pierceCeiling
            ? ABYSS_SHELF_HEIGHT + UPPER_VOID_TOP_Y
            : ABYSS_SHELF_HEIGHT;
          dummy.position.set(seg.cx, bodyTop, seg.cz);
          // Subtle visual tilt ONLY on tall non-walkable walls in 'tilted_subsidence'!
          const tiltZ =
            seg.zoneId === 'tilted_subsidence' && seg.pierceCeiling
              ? ((Math.round(seg.cx) % 3) - 1) * 0.065
              : 0;
          dummy.rotation.set(0, 0, tiltZ);
          dummy.scale.set(
            Math.max(0.4, seg.sx - 0.06),
            bodyH,
            Math.max(0.4, seg.sz - 0.06)
          );
          dummy.updateMatrix();
          m.setMatrixAt(idx, dummy.matrix);
        });
        dummy.rotation.set(0, 0, 0);
        m.instanceMatrix.needsUpdate = true;
        m.frustumCulled = false;
        group.add(m);
      };

      addBodyInstances(stdSegs, this.bookcaseMat);
      addBodyInstances(catSegs, this.catalogMat);

      if (walkableSegs.length > 0) {
        const crownMesh = new THREE.InstancedMesh(
          this.topAlignedBoxGeo,
          this.woodMat,
          walkableSegs.length
        );
        walkableSegs.forEach((seg, idx) => {
          dummy.position.set(seg.cx, seg.topY, seg.cz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(seg.sx, 0.16, seg.sz);
          dummy.updateMatrix();
          crownMesh.setMatrixAt(idx, dummy.matrix);
        });
        crownMesh.instanceMatrix.needsUpdate = true;
        crownMesh.frustumCulled = false;
        group.add(crownMesh);
      }

      const pilasterMesh = new THREE.InstancedMesh(
        this.topAlignedBoxGeo,
        this.woodMat,
        segments.length * 2
      );
      let pilIdx = 0;

      const glitchBlocks: Array<{
        x: number;
        y: number;
        z: number;
        sx: number;
        sy: number;
        sz: number;
        rotY: number;
        rotZ: number;
      }> = [];

      const protrudingDrawers: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }> = [];
      const ironRailingBars: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }> = [];

      segments.forEach((seg) => {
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

        // Zone 7 Iron Railings along narrow gallery ridges (Photo 7!)
        if (seg.hasIronRailing && !seg.pierceCeiling) {
          const edgeOff = (seg.orientation === 'Z' ? seg.sx : seg.sz) * 0.5 - 0.04;
          const len = seg.orientation === 'Z' ? seg.sz : seg.sx;
          // Top handrail
          ironRailingBars.push({
            x: seg.cx + (seg.orientation === 'Z' ? edgeOff : 0),
            y: seg.topY + 0.92,
            z: seg.cz + (seg.orientation === 'X' ? edgeOff : 0),
            sx: seg.orientation === 'X' ? len : 0.035,
            sy: 0.035,
            sz: seg.orientation === 'Z' ? len : 0.035,
          });
          // Vertical balusters
          const posts = Math.max(2, Math.floor(len / 0.85));
          for (let p = 0; p < posts; p++) {
            const t = (p / Math.max(1, posts - 1) - 0.5) * (len - 0.12);
            ironRailingBars.push({
              x: seg.cx + (seg.orientation === 'Z' ? edgeOff : t),
              y: seg.topY + 0.46,
              z: seg.cz + (seg.orientation === 'X' ? edgeOff : t),
              sx: 0.025,
              sy: 0.92,
              sz: 0.025,
            });
          }
        }

        // Zone 9 Protruding Climbable Index Drawers jutting out of tall catalog walls!
        const gHash = hash2i(Math.round(seg.cx * 7), Math.round(seg.cz * 7), this.seed + 3319);
        if (!nearMainRoute(Math.round(seg.cx/GRID_PITCH),Math.round((seg.cz-FIRST_ROW_Z)/GRID_PITCH),2) && seg.isCatalog && (seg.pierceCeiling || seg.topY > -2.0) && gHash < 0.48) {
          const baseH = this.getLocalShelfReferenceY(seg.cx, seg.cz);
          for (let step = 0; step < 3; step++) {
            const dy = baseH + 0.75 + step * 1.15;
            const outSign = step % 2 === 0 ? 1 : -1;
            const jut = 0.56;
            const dx = seg.orientation === 'Z' ? outSign * (seg.sx * 0.5 + jut * 0.45) : (step - 1) * 0.65;
            const dz = seg.orientation === 'X' ? outSign * (seg.sz * 0.5 + jut * 0.45) : (step - 1) * 0.65;
            protrudingDrawers.push({
              x: seg.cx + dx,
              y: dy,
              z: seg.cz + dz,
              sx: seg.orientation === 'Z' ? jut : 0.62,
              sy: 0.24,
              sz: seg.orientation === 'X' ? jut : 0.62,
            });

            const dCol: AABBCollider = {
              minX: seg.cx + dx - 0.30,
              maxX: seg.cx + dx + 0.30,
              minY: dy - 0.24,
              maxY: dy,
              minZ: seg.cz + dz - 0.30,
              maxZ: seg.cz + dz + 0.30,
              surface: 'wood',
              climbable: true,
            };
            colliders.push(dCol);
            this.insertColliderIntoGrid(dCol);
          }
        }

        // Shifted / Displaced Glitch Shelf Sections along Zone Seams!
        const glitchProb = seg.seamIntensity > 0.25 ? 0.34 : 0.055;
        if (gHash < glitchProb) {
          const shiftOut = (gHash < glitchProb * 0.5 ? -1 : 1) * (0.30 + ((gHash * 13) % 1) * 0.26);
          const gy = seg.pierceCeiling ? 1.5 + ((gHash * 29) % 9) : seg.topY - 1.1 - ((gHash * 17) % 3.2);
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

          if (whispers.length < 1 && gHash < glitchProb * 0.22) {
            whispers.push({
              pos: new THREE.Vector3(seg.cx, seg.pierceCeiling ? 0 : seg.topY + 1.2, seg.cz),
              cooldown: 6.0 + Math.random() * 10.0,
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
          climbable: true, // Tall book walls are valid wallrun surfaces, not merely scenery.
        };
        colliders.push(col);
        this.insertColliderIntoGrid(col);
      });

      pilasterMesh.instanceMatrix.needsUpdate = true;
      pilasterMesh.frustumCulled = false;
      group.add(pilasterMesh);

      if (glitchBlocks.length > 0) {
        const gMesh = new THREE.InstancedMesh(this.topAlignedBoxGeo, this.bookcaseMat, glitchBlocks.length);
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

      if (protrudingDrawers.length > 0) {
        const dMesh = new THREE.InstancedMesh(this.topAlignedBoxGeo, this.woodMat, protrudingDrawers.length);
        protrudingDrawers.forEach((pd, i) => {
          dummy.position.set(pd.x, pd.y, pd.z);
          dummy.scale.set(pd.sx, pd.sy, pd.sz);
          dummy.updateMatrix();
          dMesh.setMatrixAt(i, dummy.matrix);
        });
        dMesh.instanceMatrix.needsUpdate = true;
        dMesh.frustumCulled = false;
        group.add(dMesh);
      }

      if (ironRailingBars.length > 0) {
        const rMesh = new THREE.InstancedMesh(this.centerBoxGeo, this.ironMat, ironRailingBars.length);
        ironRailingBars.forEach((rb, i) => {
          dummy.position.set(rb.x, rb.y, rb.z);
          dummy.scale.set(rb.sx, rb.sy, rb.sz);
          dummy.updateMatrix();
          rMesh.setMatrixAt(i, dummy.matrix);
        });
        rMesh.instanceMatrix.needsUpdate = true;
        rMesh.frustumCulled = false;
        group.add(rMesh);
      }

      // Proper Cloth & Paper 3D Books on Shelf Crowns + Dramatic Behind-Your-Back Sliding Wall Sections!
      this.buildCrownBooksAndMutableWalls(walkableSegs, group, colliders, mutables);
    }

    // 3. Build Low Sagging Bookcase Lintels (~1.08m clearance -> Sprint-Slide obstacles!)
    if (slideBeams.length > 0) {
      const sbMesh = new THREE.InstancedMesh(this.bottomAlignedBoxGeo, this.bookcaseMat, slideBeams.length);
      slideBeams.forEach((sb, idx) => {
        const sx = sb.axis === 'Z' ? GRID_PITCH * 1.45 : 0.92;
        const sz = sb.axis === 'X' ? GRID_PITCH * 1.45 : 0.92;
        const beamH = 2.6;
        dummy.position.set(sb.wx, sb.bottomY, sb.wz);
        dummy.rotation.set(0, 0, 0.035); // Subtle sagging cant!
        dummy.scale.set(sx, beamH, sz);
        dummy.updateMatrix();
        sbMesh.setMatrixAt(idx, dummy.matrix);

        // Overhead collider starting at walkY + 1.08m: blocks standing (1.72m) & crouching (1.18m) -> requires Slide (0.88m)!
        const bCol: AABBCollider = {
          minX: sb.wx - sx * 0.48,
          maxX: sb.wx + sx * 0.48,
          minY: sb.bottomY,
          maxY: sb.bottomY + beamH,
          minZ: sb.wz - sz * 0.48,
          maxZ: sb.wz + sz * 0.48,
          surface: 'wood',
          climbable: false,
        };
        colliders.push(bCol);
        this.insertColliderIntoGrid(bCol);
      });
      dummy.rotation.set(0, 0, 0);
      sbMesh.instanceMatrix.needsUpdate = true;
      sbMesh.frustumCulled = false;
      group.add(sbMesh);
    }

    // 4. Build Variable-Height 3D Hanging Ceiling Bookcases & Fluorescent Light Tubes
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

        if (cb.hasFluorescent) {
          const fHash = hash2i(Math.round(cb.cx * 3), Math.round(cb.cz * 3), this.seed + 8101);
          const isBrokenFlicker = fHash < 0.34;

          const housing = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.05, 1.55), this.ironMat);
          housing.position.set(cb.cx, cb.bottomY - 0.025, cb.cz);
          if (cb.orientation === 'X') housing.rotation.y = Math.PI * 0.5;
          group.add(housing);

          // Individual BasicMaterial per tube so any tube can flicker OR suddenly click off behind your back!
          const tubeMat = new THREE.MeshBasicMaterial({ color: 0xdcf2ff });
          const tube = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.035, 1.46), tubeMat);
          tube.userData.ownsMaterial = true;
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
            switchedOffBehind: false,
            seenLit: false,
          });
        }
      });

      ceilInst.instanceMatrix.needsUpdate = true;
      ceilInst.frustumCulled = false;
      group.add(ceilInst);
    }

    // 5. Zone 6 Book-Floor Plazas (Photo 8: walkable floor made of upward-facing recessed book spines!)
    if (bookFloorCells.length > 0) {
      const bfBody = new THREE.InstancedMesh(
        this.topAlignedBoxGeo,
        this.ceilingMat,
        bookFloorCells.length
      );
      bookFloorCells.forEach((bf, idx) => {
        dummy.position.set(bf.wx, bf.topY, bf.wz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(GRID_PITCH + 0.02, ABYSS_SHELF_HEIGHT, GRID_PITCH + 0.02);
        dummy.updateMatrix();
        bfBody.setMatrixAt(idx, dummy.matrix);

        const col: AABBCollider = {
          minX: bf.wx - GRID_PITCH * 0.51,
          maxX: bf.wx + GRID_PITCH * 0.51,
          minY: bf.topY - 60.0,
          maxY: bf.topY,
          minZ: bf.wz - GRID_PITCH * 0.51,
          maxZ: bf.wz + GRID_PITCH * 0.51,
          surface: 'wood',
          climbable: true,
        };
        colliders.push(col);
        this.insertColliderIntoGrid(col);
      });
      bfBody.instanceMatrix.needsUpdate = true;
      bfBody.frustumCulled = false;
      group.add(bfBody);
    }

    // 6. Zone 3 Lattice Trusses & Zone 7 Hanging Cast-Iron Plaques + High Light-Slits!
    if (hasAnyLatticeTruss) {
      this.buildLatticeCanopyTrusses(startGx, startGz, group);
    }
    if (hasAtriumZone) {
      this.buildAtriumPlaquesAndLightSlits(startGx, startGz, group, plaques);
    }

    // 7. Stone Gallery Terraces (with optional iron railings in Zone 7!)
    if (marbleCells.length > 0) {
      const mMesh = new THREE.InstancedMesh(
        this.topAlignedBoxGeo,
        this.marbleOpaqueMat,
        marbleCells.length
      );
      const railBars: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }> = [];

      marbleCells.forEach((mc, idx) => {
        dummy.position.set(mc.wx, mc.topY, mc.wz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(GRID_PITCH + 0.02, ABYSS_SHELF_HEIGHT, GRID_PITCH + 0.02);
        dummy.updateMatrix();
        mMesh.setMatrixAt(idx, dummy.matrix);

        if (mc.hasRailing) {
          railBars.push({
            x: mc.wx,
            y: mc.topY + 0.92,
            z: mc.wz,
            sx: 0.04,
            sy: 0.04,
            sz: GRID_PITCH,
          });
          railBars.push({
            x: mc.wx,
            y: mc.topY + 0.46,
            z: mc.wz - 0.65,
            sx: 0.028,
            sy: 0.92,
            sz: 0.028,
          });
          railBars.push({
            x: mc.wx,
            y: mc.topY + 0.46,
            z: mc.wz + 0.65,
            sx: 0.028,
            sy: 0.92,
            sz: 0.028,
          });
        }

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

      if (railBars.length > 0) {
        const rInst = new THREE.InstancedMesh(this.centerBoxGeo, this.ironMat, railBars.length);
        railBars.forEach((rb, i) => {
          dummy.position.set(rb.x, rb.y, rb.z);
          dummy.scale.set(rb.sx, rb.sy, rb.sz);
          dummy.updateMatrix();
          rInst.setMatrixAt(i, dummy.matrix);
        });
        rInst.instanceMatrix.needsUpdate = true;
        rInst.frustumCulled = false;
        group.add(rInst);
      }
    }

    this.buildZoneDetails(group, colliders, plaques, startGx, startGz);
    this.scene.add(group);
    for(const m of mutables)if(this.mutableJournal?.has(`${m.posA.x},${m.posA.z}`))this.setMutableState(m,this.mutableJournal.get(`${m.posA.x},${m.posA.z}`)!);
    return { key, cx, cz, group, colliders, flickers, mutables, plaques, whispers };
  }

  /**
   * Populates realistic clothbound/paper-paged 3D books on shelf crowns (using `bookPropMat`!)
   * AND spawns unmistakable 4.2m-tall Mutable Bookcase Wall Sections that seal/open behind your back!
   */
  private buildCrownBooksAndMutableWalls(
    walkableSegs: LowerSegment[],
    group: THREE.Group,
    colliders: AABBCollider[],
    mutables: MutableWallShift[]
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

    // Realistic desaturated archival cloth book-cover colors
    const palette: Array<[number, number, number]> = [
      [0.62, 0.58, 0.50], // Aged linen ivory
      [0.18, 0.20, 0.23], // Slate charcoal
      [0.36, 0.19, 0.17], // Desaturated oxblood
      [0.20, 0.26, 0.32], // Faded Prussian blue
      [0.24, 0.28, 0.22], // Archive olive
      [0.38, 0.31, 0.24], // Worn calfskin
    ];

    for (let i = 0; i < walkableSegs.length; i++) {
      const seg = walkableSegs[i];
      const routeGx=Math.round(seg.cx/GRID_PITCH), routeGz=Math.round((seg.cz-FIRST_ROW_Z)/GRID_PITCH);
      if (nearMainRoute(routeGx,routeGz,2) || sampleAnomalyRoom(routeGx,routeGz,this.seed)?.inside) continue;
      const h = hash2i(Math.round(seg.cx * 10), Math.round(seg.cz * 10), this.seed + 719);

      if (h < 0.56) {
        const count = Math.min(7, 2 + Math.floor(h * 10));
        const edgeSide = h < 0.28 ? -1 : 1;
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
              x: bx + st * 0.012,
              y: seg.topY + 0.022 + st * 0.044,
              z: bz,
              sx: 0.23,
              sy: 0.044,
              sz: 0.31,
              rotY: subH * 3.14 + st * 0.22,
              r: cr,
              g: cg,
              b: cb,
            });
          }
        }
      }

      // Dramatic Behind-Your-Back Shifting Bookcase Wall (up to 2 per chunk!)
      // A full 1.85m x 4.2m bookcase block that slides across the corridor or seals a portal behind you!
      if (mutables.length < 2 && (seg.sx > 3.0 || seg.sz > 3.0) && h > 0.62) {
        const wallSx = seg.orientation === 'Z' ? 0.92 : 1.85;
        const wallSz = seg.orientation === 'X' ? 0.92 : 1.85;
        const wallSy = 4.2;

        const mesh = new THREE.Mesh(this.bottomAlignedBoxGeo, this.bookcaseMat);
        mesh.scale.set(wallSx, wallSy, wallSz);

        const crown = new THREE.Mesh(this.bottomAlignedBoxGeo, this.woodMat);
        crown.scale.set(wallSx + 0.06, 0.14, wallSz + 0.06);

        // State A: tucked off to the side chasm; State B: blocking right across the walkable shelf!
        const sideOffset = GRID_PITCH;
        const posA = new THREE.Vector3(
          seg.cx + (seg.orientation === 'Z' ? sideOffset : 0),
          seg.topY - 0.4,
          seg.cz + (seg.orientation === 'X' ? sideOffset : 0)
        );
        const posB = new THREE.Vector3(seg.cx, seg.topY, seg.cz);

        mesh.position.copy(posA);
        crown.position.set(posA.x, posA.y + wallSy, posA.z);
        group.add(mesh);
        group.add(crown);

        const col: AABBCollider = {
          minX: posA.x - wallSx * 0.5,
          maxX: posA.x + wallSx * 0.5,
          minY: posA.y,
          maxY: posA.y + wallSy + 0.14,
          minZ: posA.z - wallSz * 0.5,
          maxZ: posA.z + wallSz * 0.5,
          surface: 'wood',
          climbable: true,
        };
        colliders.push(col);
        this.insertColliderIntoGrid(col);

        mutables.push({
          mesh,
          crownMesh: crown,
          collider: col,
          posA,
          posB,
          rotYA: 0,
          rotYB: 0.06, // Slight uncanny cant after sliding across behind you!
          sx: wallSx,
          sy: wallSy,
          sz: wallSz,
          stateB: false,
          seenCurrentState: false,
          behindTimer: 0,
        });
      }
    }

    if (propTomes.length > 0) {
      // Uses dedicated `bookPropMat` (cloth cover + cream layered paper page-block edges)!
      const tomeMesh = new THREE.InstancedMesh(
        this.centerBoxGeo,
        this.bookPropMat,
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
        colObj.setRGB(t.r, t.g, t.b);
        tomeMesh.setColorAt(idx, colObj);
      });
      tomeMesh.instanceMatrix.needsUpdate = true;
      if (tomeMesh.instanceColor) tomeMesh.instanceColor.needsUpdate = true;
      tomeMesh.frustumCulled = false;
      group.add(tomeMesh);
    }
  }

  /**
   * Zone 7 (Reference Photo 7): Hanging Cast-Iron Sector Plaques on Chains + High Pale Light-Slits!
   */
  private buildAtriumPlaquesAndLightSlits(
    startGx: number,
    startGz: number,
    group: THREE.Group,
    plaques: SwayingPlaque[]
  ): void {
    const baseY = this.evaluateGridCell(startGx + 6, startGz + 6).topY;

    // Spawn 1-2 hanging cast-iron plaques suspended from wall brackets along the atrium gallery!
    for (let i = 0; i < 2; i++) {
      const gx = startGx + (i === 0 ? 1 : 10);
      const gz = startGz + 3 + i * 5;
      const c = this.evaluateGridCell(gx, gz);
      if (c.zoneId !== 'cathedral_atrium') continue;

      const wx = gx * GRID_PITCH + (i === 0 ? 0.55 : -0.55);
      const wz = FIRST_ROW_Z + gz * GRID_PITCH;
      const hangY = baseY + 2.85;

      const pivot = new THREE.Group();
      pivot.position.set(wx, hangY, wz);

      // Iron wall arm
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.04, 0.04), this.ironMat);
      arm.position.set(i === 0 ? -0.35 : 0.35, 0, 0);
      pivot.add(arm);

      // Twin hanging chains
      for (const czOff of [-0.32, 0.32]) {
        const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.72, 6), this.ironMat);
        chain.position.set(0, -0.36, czOff);
        pivot.add(chain);
      }

      // Double-sided cast-iron signboard ("СЕКТОР А-17 / УРОВНИ ∞")
      const pIdx = Math.abs(gx * 7 + gz * 13) % this.plaqueMats.length;
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.48, 0.96), this.plaqueMats[pIdx]);
      board.position.set(0, -0.92, 0);
      pivot.add(board);

      group.add(pivot);
      plaques.push({ pivot, phase: gx * 0.7 + gz * 1.3 });
    }

    // Tall pale vertical window-slit high up in the cathedral atrium wall (exact focal glow in Photo 7!)
    if (Math.abs(startGz) % 24 === 0) {
      const slitX = (startGx + 5.5) * GRID_PITCH;
      const slitZ = FIRST_ROW_Z + (startGz + 6) * GRID_PITCH;
      const slit = new THREE.Mesh(new THREE.BoxGeometry(0.55, 7.5, 0.25), this.lightSlitMat);
      slit.position.set(slitX, baseY + 15.5, slitZ);
      group.add(slit);

      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.textures.glowSprite,
          color: 0xd0dce6,
          blending: THREE.AdditiveBlending,
          transparent: true,
          opacity: 0.42,
          depthWrite: false,
        })
      );
      halo.position.set(slitX, baseY + 15.5, slitZ);
      halo.scale.set(4.5, 10.5, 1.0);
      group.add(halo);
    }
  }

  private buildLatticeCanopyTrusses(startGx: number, startGz: number, group: THREE.Group): void {
    const chunkCenterX = (startGx + CHUNK_CELLS * 0.5 - 0.5) * GRID_PITCH;
    const chunkCenterZ = FIRST_ROW_Z + (startGz + CHUNK_CELLS * 0.5 - 0.5) * GRID_PITCH;

    const bookRows: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }> = [];
    const struts: Array<{
      x: number;
      y: number;
      z: number;
      sx: number;
      sy: number;
      sz: number;
      rotZ: number;
      rotX: number;
    }> = [];

    const base=this.evaluateGridCell(startGx+6,startGz+6).topY;
    const tiers = [base+11.4, base+16.2];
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

  private buildFarSuperChunk(scx:number,scz:number):THREE.Group {
    return this.buildSpatialGroup(scx*SUPER_SIZE,(scx+1)*SUPER_SIZE,FIRST_ROW_Z+scz*SUPER_SIZE,FIRST_ROW_Z+(scz+1)*SUPER_SIZE,false).group;
  }
  private buildFarSuperChunkLegacy(scx: number, scz: number): THREE.Group {
    const group = new THREE.Group();
    const startGx = scx * SUPER_CELLS;
    const startGz = scz * SUPER_CELLS;

    const farBoxes: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }> = [];
    const farHalos: Array<{ x: number; y: number; z: number; color: number }> = [];

    for (let lz = 0; lz < SUPER_CELLS; lz += 2) {
      for (let lx = 0; lx < SUPER_CELLS; lx += 2) {
        const gx = startGx + lx;
        const gz = superCzOffset(startGz, lz);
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

        if (c.ceilingBottomY !== null && lx % 4 === 0 && lz % 4 === 0) {
          farBoxes.push({
            x: wx,
            y: UPPER_VOID_TOP_Y,
            z: wz,
            sx: GRID_PITCH * 3.8,
            sy: Math.max(4.0, UPPER_VOID_TOP_Y - c.ceilingBottomY),
            sz: GRID_PITCH * 3.8,
          });
        }

        if (c.hasFluorescentTube && c.ceilingBottomY !== null) {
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
          opacity: 0.62,
          depthWrite: false,
        })
      );
      sp.position.set(h.x, h.y, h.z);
      sp.scale.set(3.4, 2.4, 1.0);
      group.add(sp);
    }

    this.scene.add(group);
    return group;
  }

  private updateLightsShiftsAndShadows(
    playerPos: THREE.Vector3,
    camForward: THREE.Vector3,
    camRight: THREE.Vector3,
    dt: number,
    time: number
  ): void {
    this.globalRealityShiftCooldown = Math.max(0, this.globalRealityShiftCooldown - dt);
    this.lightOffBehindCooldown = Math.max(0, this.lightOffBehindCooldown - dt);
    this.globalBuzzCooldown = Math.max(0, this.globalBuzzCooldown - dt);

    const lightCandidates: Array<{
      pos: THREE.Vector3;
      color: number;
      intensity: number;
      d2: number;
    }> = [];

    const toVec = new THREE.Vector3();

    for (const chunk of this.nearChunks.values()) {
      // Gentle draft sway on hanging cast-iron sector plaques
      for (const plq of chunk.plaques) {
        const p = plq.pivot.position;
        const room=sampleAnomalyRoom(p.x/GRID_PITCH,(p.z-FIRST_ROW_Z)/GRID_PITCH,this.seed);
        plq.pivot.rotation.z = room?.inside ? 0 : Math.sin(time * 1.25 + plq.phase) * 0.032;
      }

      // 1. Overhead Fluorescent Fixtures: Flickering + Clicking OFF behind player's back!
      for (const fl of chunk.flickers) {
        if (fl.switchedOffBehind) continue;

        const d2 = fl.pos.distanceToSquared(playerPos);
        const dist = Math.sqrt(d2);
        toVec.subVectors(fl.pos, playerPos).divideScalar(Math.max(0.01, dist));
        const facingDot = toVec.dot(camForward);

        if (facingDot > 0.4 && dist < 18.0) {
          fl.seenLit = true;
        } else if (
          fl.brokenSeverity>0 && fl.seenLit &&
          facingDot < -0.45 &&
          dist > 4.0 &&
          dist < 14.5 &&
          this.lightOffBehindCooldown <= 0
        ) {
          // Suddenly click OFF behind the player's head with a crisp Bakelite switch snap!
          this.lightOffBehindCooldown = 19.0 + Math.random() * 16.0;
          fl.switchedOffBehind = true;
          (fl.tubeMesh.material as THREE.MeshBasicMaterial).color.setHex(0x161a1e);
          fl.halo.visible = false;
          // No random switch-click presence cues in v0.04.
          continue;
        }

        let brightness = 1.0;
        if (fl.brokenSeverity > 0) {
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

          if (d2 < 17 * 17 && prevBright > 0.7 && brightness < 0.3 && this.globalBuzzCooldown <= 0) {
            this.globalBuzzCooldown = 0.24 + Math.random() * 0.35;
            const pan = toVec.dot(camRight);
            const prox = 1.0 - dist / 17.0;
            this.sound.playFluorescentStutter(pan, prox);
          }
        }

        if (d2 < 46 * 46) {
          lightCandidates.push({
            pos: fl.pos,
            color: 0xc2e8ff,
            intensity: 22 * brightness,
            d2,
          });
        }
      }

      // 2. Whispering Shelf Anomalies
      for (const wn of chunk.whispers) {
        wn.cooldown -= dt;
        const d2 = wn.pos.distanceToSquared(playerPos);
        if (this.presenceDirector.intensity > .65 && this.roomAnticipation < .5 && d2 < 9.5 * 9.5 && wn.cooldown <= 0) {
          wn.cooldown = 16.0 + Math.random() * 18.0;
          toVec.subVectors(wn.pos, playerPos).normalize();
          const pan = toVec.dot(camRight);
          const prox = 1.0 - Math.sqrt(d2) / 9.5;
          this.sound.playAnomalyWhisperPulse(pan, prox);
        }
      }

      // 3. Dramatic Behind-Your-Back Wall & Passageway Shifts!
      for (const mut of chunk.mutables) {
        if(this.coopRole==='guest')continue;
        const curPos = mut.mesh.position;
        const dist = curPos.distanceTo(playerPos);
        if (dist > 21.0 || dist < 2.8) continue;

        toVec.subVectors(curPos, playerPos).divideScalar(dist);
        const facingDot = toVec.dot(camForward);

        if (facingDot > 0.42 && dist < 16.5) {
          mut.seenCurrentState = true;
          mut.behindTimer = 0;
        } else if (mut.seenCurrentState && facingDot < -0.36) {
          // Ensure target position is also safely behind & away from player body!
          const nextPos = mut.stateB ? mut.posA : mut.posB;
          if (nextPos.distanceTo(playerPos) < 2.6) continue;

          mut.behindTimer += dt;
          if (this.presenceDirector.intensity > .7 && mut.behindTimer > 2.5 && this.globalRealityShiftCooldown <= 0) {
            this.globalRealityShiftCooldown = 11.0 + Math.random() * 11.0;
            mut.stateB = !mut.stateB;
            this.mutableJournal?.set(`${mut.posA.x},${mut.posA.z}`,mut.stateB);
            mut.seenCurrentState = false;
            mut.behindTimer = 0;

            const target = mut.stateB ? mut.posB : mut.posA;
            const rotY = mut.stateB ? mut.rotYB : mut.rotYA;
            mut.mesh.position.copy(target);
            mut.mesh.rotation.y = rotY;
            mut.crownMesh.position.set(target.x, target.y + mut.sy, target.z);
            mut.crownMesh.rotation.y = rotY;

            // Update live physics AABB in spatialGrid!
            this.removeColliderFromGrid(mut.collider);
            mut.collider.minX = target.x - mut.sx * 0.5;
            mut.collider.maxX = target.x + mut.sx * 0.5;
            mut.collider.minY = target.y;
            mut.collider.maxY = target.y + mut.sy + 0.14;
            mut.collider.minZ = target.z - mut.sz * 0.5;
            mut.collider.maxZ = target.z + mut.sz * 0.5;
            this.insertColliderIntoGrid(mut.collider);

            const pan = toVec.dot(camRight);
            this.sound.playBookRustleVariant(4,pan);
          }
        }
      }
    }

    // 4. Update Peripheral Shadow Figure ("движение тени по краям экрана краем глаза")!
    this.updatePeripheralShadow(playerPos, camForward, camRight, dt);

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

  /**
   * Spawns & animates elusive shadow movement strictly at the outer edges of the player's FOV (32°..53°).
   * Looking directly toward it causes it to immediately slip behind an adjacent bookcase corner!
   */
  private updatePeripheralShadow(
    playerPos: THREE.Vector3,
    camForward: THREE.Vector3,
    camRight: THREE.Vector3,
    dt: number
  ): void {
    if(this.parkourBusy){this.shadowActive=false;this.shadowGroup.visible=false;this.shadowSpawnCooldown=Math.max(this.shadowSpawnCooldown,5);return;}
    for (const m of this.shadowBodyMats) m.uniforms.time.value += dt;
    this.shadowGroup.lookAt(playerPos.x, this.shadowGroup.position.y, playerPos.z);
    this.shadowGroup.scale.x = this.shadowRetreating ? Math.max(0.015, 1 - this.shadowRetreatTimer / 0.45) : 1;
    const horizFwd = new THREE.Vector3(camForward.x, 0, camForward.z);
    if (horizFwd.lengthSq() < 0.01) return;
    horizFwd.normalize();

    if (!this.shadowActive) {
      if (this.presenceDirector.intensity < .5) return;
      this.shadowSpawnCooldown -= dt;
      if (this.shadowSpawnCooldown > 0) return;

      const walls:AABBCollider[]=[];
      this.queryCollidersNear(playerPos.x-26,playerPos.x+26,playerPos.z-26,playerPos.z+26,walls);
      const corner=findCornerShadow({x:playerPos.x,y:playerPos.y+1.6,z:playerPos.z},horizFwd,camRight,walls);
      if(corner){
        this.shadowStartPos.set(corner.position.x,corner.position.y,corner.position.z);
        this.shadowHidePos.set(corner.hide.x,corner.hide.y,corner.hide.z);
        const shape=Math.floor(Math.random()*5);
        this.shadowGroup.scale.y=[.8,1.15,.95,1.3,.7][shape];
        for(const m of this.shadowBodyMats)m.uniforms.shape.value=shape;
        this.shadowGroup.position.copy(this.shadowStartPos);
        this.shadowGroup.visible = true;
        this.shadowActive = true;
        this.shadowRetreating = false;
        this.shadowTimer = 0;
        this.shadowRetreatTimer = 0;
        this.shadowMaxLife = 2.1 + Math.random() * 1.1;
        this.shadowSpawnCooldown = 14.0 + Math.random() * 15.0;
        for (const m of this.shadowBodyMats) m.uniforms.opacity.value = 0.90;
      } else {
        this.shadowSpawnCooldown = 2.5;
      }
      return;
    }

    // Active shadow update
    this.shadowTimer += dt;
    const toShadow = new THREE.Vector3().subVectors(this.shadowGroup.position, playerPos);
    const dist = toShadow.length();
    toShadow.divideScalar(Math.max(0.01, dist));
    const dot = toShadow.dot(camForward);

    // Trigger rapid slip-behind-corner if player turns camera toward it (dot > 0.84 -> < 32° from center) or life expires!
    if (!this.shadowRetreating && (dot > 0.84 || this.shadowTimer >= this.shadowMaxLife || dist < 6.5)) {
      this.shadowRetreating = true;
      this.shadowRetreatTimer = 0;
      // Silent architectural presence: no extra random sound category.
    }

    if (!this.shadowRetreating) {
      // Subtle creeping motion across the peripheral edge of vision!
      const creepT = clamp(this.shadowTimer / this.shadowMaxLife, 0, 1) * 0.08;
      this.shadowGroup.position.lerpVectors(this.shadowStartPos, this.shadowHidePos, creepT);
    } else {
      this.shadowRetreatTimer += dt;
      const rt = clamp(this.shadowRetreatTimer / 0.45, 0, 1);
      this.shadowGroup.position.lerpVectors(
        this.shadowGroup.position,
        this.shadowHidePos,
        0.35 + rt * 0.65
      );
      for (const m of this.shadowBodyMats) {
        m.uniforms.opacity.value = 0.90 * (1.0 - rt);
      }
      if (rt >= 1.0) {
        this.shadowActive = false;
        this.shadowGroup.visible = false;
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

  /** The periodic copy is translated vertically only; never choose another room. */
  public getLoopCeilingY(x:number,z:number):number {
    const roofs=spacesInBounds(x-.01,x+.01,z-.01,z+.01,this.seed).flatMap(l=>l.volumes).filter(v=>v.role==='roof'&&Math.abs(x-v.x)<=v.w/2+.001&&Math.abs(z-v.z)<=v.d/2+.001);
    return roofs.length?Math.min(...roofs.map(v=>v.y-v.h/2)):CEILING_Y;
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

  private createPaperSheetGeometry(): THREE.BufferGeometry {
    const geo=new THREE.PlaneGeometry(1.2,2.1,12,18);
    const p=geo.attributes.position;
    for(let i=0;i<p.count;i++) {
      const x=p.getX(i), y=p.getY(i);
      p.setZ(i,.08*Math.sin(x*4+y*2)+.10*Math.pow(Math.abs(y)/1.05,5));
      p.setX(i,x+.018*Math.sin(y*17));
    }
    geo.computeVertexNormals(); return geo;
  }

  public getRoomAnticipation(): number { return this.roomAnticipation; }

  private disturbances:Array<{group:THREE.Group;age:number;paper:boolean}>=[];
  public onSharedImpact:((value:{kind:'impact';x:number;y:number;z:number;speed:number;returning:boolean})=>void)|null=null;
  public onSharedDisturbance:((value:{kind:'disturbance';paper:boolean;x:number;y:number;z:number;yaw:number})=>void)|null=null;
  public showDisturbance(value:{paper:boolean;x:number;y:number;z:number;yaw:number}):void {
    if(this.disturbances.length>=8)return;
    const group=new THREE.Group();group.position.set(value.x,value.y,value.z);group.rotation.y=value.yaw;
    for(let i=0;i<5;i++) {
      const mesh=new THREE.Mesh(value.paper?this.paperSheetGeo:this.centerBoxGeo,value.paper?this.paperMat:this.bookPropMat);
      mesh.position.set((i-2)*.24,0,0);mesh.scale.set(value.paper?.3:.17,value.paper?.6:.24,value.paper?1:.3);
      group.add(mesh);
    }
    const attachment=(x:number,y:number,z:number,sx:number,sy:number,sz:number)=>{
      const support=new THREE.Mesh(this.centerBoxGeo,this.woodMat);support.position.set(x,y,z);support.scale.set(sx,sy,sz);group.add(support);
    };
    if(value.paper)attachment(0,.6,-.2,1.4,.06,.6);
    else {attachment(0,-.16,-.22,1.4,.08,.65);attachment(.48,-.94,-.22,.4,.08,.65);}
    this.scene.add(group);this.disturbances.push({group,age:0,paper:value.paper});this.sound.playBookRustleVariant(value.paper?1:3,0);
  }
  private updateDisturbances(dt:number,player:THREE.Vector3):void {
    for(let j=this.disturbances.length-1;j>=0;j--) {
      const d=this.disturbances[j];d.age+=dt;
      d.group.children.slice(0,5).forEach((mesh,i)=>{
        const t=Math.max(0,d.age-i*.22);
        if(d.paper) {mesh.rotation.x=Math.sin(Math.min(t,2)*Math.PI)*.65;mesh.position.z=Math.sin(Math.min(t,2)*Math.PI)*.25;}
        else {mesh.position.z=Math.min(.65,t*.55);if(i===4&&t>1.2){mesh.position.y=-Math.min(.75,(t-1.2)**2*2);mesh.rotation.x=Math.min(Math.PI/2,(t-1.2)*2);}}
      });
      if(d.age>90&&d.group.position.distanceTo(player)>30){this.scene.remove(d.group);this.disturbances.splice(j,1);}
    }
  }
  private spatialPresenceStep(source:THREE.Vector3,player:THREE.Vector3,right:THREE.Vector3):void {
    const origin=player.clone().add(new THREE.Vector3(0,1.3,0)),delta=source.clone().sub(origin),distance=delta.length();
    const candidates:AABBCollider[]=[];
    this.queryCollidersNear(Math.min(origin.x,source.x),Math.max(origin.x,source.x),Math.min(origin.z,source.z),Math.max(origin.z,source.z),candidates);
    const ray=new THREE.Ray(origin,delta.clone().normalize()),hit=new THREE.Vector3();
    const occluded=candidates.some(c=>ray.intersectBox(new THREE.Box3(new THREE.Vector3(c.minX,c.minY,c.minZ),new THREE.Vector3(c.maxX,c.maxY,c.maxZ)),hit)&&hit.distanceTo(origin)<distance-.2);
    this.sound.playRemoteFootstep(delta.normalize().dot(right),distance,Boolean(occluded));
  }
  private updatePresence(dt:number, player:THREE.Vector3, forward:THREE.Vector3, right:THREE.Vector3): void {
    const moving=this.presencePreviousPos ? player.distanceToSquared(this.presencePreviousPos)>dt*dt*.12 : false;
    if(!this.presencePreviousPos) this.presencePreviousPos=player.clone();
    this.presencePreviousPos.copy(player);
    const gx=player.x/GRID_PITCH,gz=(player.z-FIRST_ROW_Z)/GRID_PITCH;
    const room=sampleAnomalyRoom(gx,gz,this.seed);
    const target=room?.anticipation ?? 0;
    this.roomAnticipation=lerp(this.roomAnticipation,target,1-Math.exp(-dt*.7));
    this.sound.setPresenceContext(this.presenceDirector.intensity,this.roomAnticipation,Boolean(room?.inside));
    const events=this.presenceDirector.update(dt,moving);
    this.tailCooldown-=dt;this.tailStepDelay-=dt;
    if(this.presenceDirector.intensity>.7&&moving&&this.tailCooldown<=0) {this.tailSteps=3+Math.floor(Math.random()*3);this.tailStepDelay=.35;this.tailCooldown=24+Math.random()*23;}
    if(this.tailSteps>0&&this.tailStepDelay<=0&&!this.parkourBusy) {
      const distance=Math.random()<.15?1.5+Math.random()*1.5:4+Math.random()*4;
      const source=player.clone().addScaledVector(forward,-distance).addScaledVector(right,Math.sin(this.tailSteps)*.7);
      this.spatialPresenceStep(source,player,right);
      this.tailSteps--;this.tailStepDelay=moving?.47+Math.random()*.08:.7;
      if(!moving)this.tailSteps=0;
    }
    for(const event of events) {
      if(this.parkourBusy || (this.roomAnticipation>.5&&Math.random()<.4)) continue;
      if(event==='extra_step') this.spatialPresenceStep(player.clone().addScaledVector(forward,-(Math.random()<.2?2:6)),player,right);
      else if(event==='orbit_steps') this.orbitStep={remaining:4,delay:.9,phase:Math.random()*6.28};
      else if(event==='peripheral') this.shadowSpawnCooldown=0;
      else if(event==='paper_flutter'||event==='book_recede') {
        if(this.coopRole==='guest') continue;
        // Pick actual architecture rather than a floating prop in empty space.
        let target:THREE.Vector3|null=null;let targetYaw=0;
        for(let step=3;step<10&&!target;step++) {
          const p=player.clone().addScaledVector(forward,step).addScaledVector(right,5);
          const gx=Math.round(p.x/GRID_PITCH),gz=Math.round((p.z-FIRST_ROW_Z)/GRID_PITCH),cell=this.evaluateGridCell(gx,gz);
          if(cell.occupied&&cell.pierceCeiling) {
            for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
              const neighbour=this.evaluateGridCell(gx+dx,gz+dz);
              if(neighbour.occupied&&!neighbour.pierceCeiling&&Math.abs(neighbour.topY-player.y)<2) {
                target=new THREE.Vector3(gx*GRID_PITCH+dx*.55,player.y+1.3,FIRST_ROW_Z+gz*GRID_PITCH+dz*.55);targetYaw=Math.atan2(dx,dz);break;
              }
            }
          }
        }
        if(target) {
          const value={kind:'disturbance' as const,paper:event==='paper_flutter',x:target.x,y:target.y,z:target.z,yaw:targetYaw};
          this.showDisturbance(value);this.onSharedDisturbance?.(value);
        }
      } else this.spawnVisualPresence(event,player,forward,right);
    }
    if(this.parkourBusy) this.orbitStep=null;
    if(this.orbitStep) {
      const orbit=this.orbitStep;orbit.delay-=dt;
      if(orbit.delay<=0) {
        const source=new THREE.Vector3(player.x+Math.cos(orbit.phase)*6,player.y,player.z+Math.sin(orbit.phase)*6);
        this.spatialPresenceStep(source,player,right);
        orbit.phase+=1.15;orbit.delay=.75+Math.random()*.55;orbit.remaining--;
        if(orbit.remaining===0) this.orbitStep=null;
      }
    }
    for(let i=this.visualPresences.length-1;i>=0;i--) {
      const v=this.visualPresences[i];v.age+=dt;
      const distance=player.distanceTo(v.origin);
      if(v.trace) {
        if(distance>10) v.seen=true;
        v.mesh.visible=v.seen;
      } else if(v.kind==='paper_flutter') {
        v.mesh.position.y=v.origin.y+Math.sin(Math.min(v.age/5,1)*Math.PI)*.55;
        v.mesh.rotation.x=-1.2+Math.sin(v.age*1.5)*.18;
      } else {
        v.mesh.position.z=v.origin.z-Math.min(v.age/4,1)*.4;
        v.mesh.scale.z=.28*Math.max(.015,1-v.age/4);
      }
      if(v.age>(v.trace?240:6)||distance>90) {this.scene.remove(v.mesh);this.visualPresences.splice(i,1);}
    }
  }

  private spawnVisualPresence(kind:PresenceEvent, player:THREE.Vector3, forward:THREE.Vector3, right:THREE.Vector3): void {
    if(this.visualPresences.length>=16) return;
    const side=Math.random()<.5?-1:1;
    const target=kind==='dust_trace' ? player.clone() : player.clone().addScaledVector(forward,10).addScaledVector(right,side*7);
    let gx=Math.round(target.x/GRID_PITCH),gz=Math.round((target.z-FIRST_ROW_Z)/GRID_PITCH);
    let cell=this.evaluateGridCell(gx,gz);
    if(kind==='book_recede') {
      let found=false;
      for(let dz=-3;dz<=3&&!found;dz++) for(let dx=-3;dx<=3;dx++) {
        const c=this.evaluateGridCell(gx+dx,gz+dz);
        if(c.occupied&&c.pierceCeiling) {gx+=dx;gz+=dz;cell=c;found=true;break;}
      }
      if(!found) return;
    }
    if(!cell.occupied||(cell.pierceCeiling&&kind!=='book_recede')||Math.abs(cell.topY-player.y)>4) return;
    const key=`${gx},${gz}:${kind}`;
    if(this.visitedPresenceSites.has(key)) return;
    this.visitedPresenceSites.add(key);
    // Bound session history, even over an infinitely streamed world.
    if(this.visitedPresenceSites.size>256) this.visitedPresenceSites.delete(this.visitedPresenceSites.values().next().value!);
    const trace=kind==='dust_trace';
    const mesh=new THREE.Mesh(kind==='paper_flutter'?this.paperSheetGeo:this.centerBoxGeo,
      trace?this.dustTraceMat:kind==='book_recede'?this.bookPropMat:this.paperMat);
    mesh.position.set(gx*GRID_PITCH,cell.topY+(trace?.012:.2),FIRST_ROW_Z+gz*GRID_PITCH);
    if(trace) {mesh.scale.set(.7,.008,1.6);mesh.rotation.y=.35;mesh.visible=false;}
    else if(kind==='book_recede') {
      mesh.scale.set(.12,.32,.28);
      mesh.position.y=player.y+1.1;
      mesh.position.z+=GRID_PITCH*.5+.08;
    }
    else {mesh.scale.set(.35,.35,.35);mesh.rotation.x=-1.2;}
    this.scene.add(mesh);
    this.visualPresences.push({mesh,origin:mesh.position.clone(),age:0,kind,seen:false,trace});
    if(!trace) this.sound.playBookRustleVariant(kind==='book_recede'?0:3,side*.6);
  }

  public getAnomalyIntensity(pos: THREE.Vector3): number {
    if(this.personalColliders&&pos.x>399900)return 0;
    const room=sampleAnomalyRoom(pos.x/GRID_PITCH,(pos.z-FIRST_ROW_Z)/GRID_PITCH,this.seed);
    const roomDistortion=room?.kind==='suspended_angles' ? room.anticipation*.12 : 0;
    return Math.max(roomDistortion,this.shadowActive ? clamp(1-pos.distanceTo(this.shadowGroup.position)/30,0,.85):0);
  }

  public findRecoveryPosition(near: THREE.Vector3): THREE.Vector3 | null {
    const candidates:AABBCollider[]=[];
    this.queryCollidersNear(near.x-8,near.x+8,near.z-8,near.z+8,candidates);
    const surfaces=[...new Set(candidates)].filter(c=>c.maxX-c.minX>.85&&c.maxZ-c.minZ>.85&&Math.abs(c.maxY-near.y)<3);
    surfaces.sort((a,b)=>Math.hypot((a.minX+a.maxX)/2-near.x,(a.minZ+a.maxZ)/2-near.z)-Math.hypot((b.minX+b.maxX)/2-near.x,(b.minZ+b.maxZ)/2-near.z));
    for(const c of surfaces) {
      const p=new THREE.Vector3(clamp(near.x,c.minX+.36,c.maxX-.36),c.maxY+.02,clamp(near.z,c.minZ+.36,c.maxZ-.36));
      if(!candidates.some(o=>o!==c&&o.maxY>p.y+.05&&o.minY<p.y+1.85&&o.minX<p.x+.32&&o.maxX>p.x-.32&&o.minZ<p.z+.32&&o.maxZ>p.z-.32)) return p;
    }
    return null;
  }

  public coopRole:'host'|'guest'|null=null;
  public remotePlayerPos:THREE.Vector3|null=null;
  private brokenLedges=new Set<string>();
  private mutableJournal=new Map<string,boolean>();
  public onCoopAction:((action:{kind:'throw';origin:number[];direction:number[]}|{kind:'ledge';position:number[]})=>void)|null=null;
  private setMutableState(m:MutableWallShift,state:boolean):void {
    if(m.stateB===state)return;
    m.stateB=state;const target=state?m.posB:m.posA,rot=state?m.rotYB:m.rotYA;
    m.mesh.position.copy(target);m.mesh.rotation.y=rot;m.crownMesh.position.set(target.x,target.y+m.sy,target.z);m.crownMesh.rotation.y=rot;
    this.removeColliderFromGrid(m.collider);
    Object.assign(m.collider,{minX:target.x-m.sx/2,maxX:target.x+m.sx/2,minY:target.y,maxY:target.y+m.sy+.14,minZ:target.z-m.sz/2,maxZ:target.z+m.sz/2});
    this.insertColliderIntoGrid(m.collider);
  }
  public captureLooseState(): {books:number[][];ledges:number[][];mutables:number[][];disturbances:number[][]} {
    const mutables:number[][]=[];
    for(const chunk of this.nearChunks.values())for(const m of chunk.mutables)mutables.push([m.posA.x,m.posA.z,m.stateB?1:0]);
    return {disturbances:(this.disturbances??[]).map(d=>[d.paper?1:0,d.group.position.x,d.group.position.y,d.group.position.z,d.group.rotation.y,d.age]),mutables:mutables.slice(0,256),books:this.projectiles.map(b=>[b.mesh.position.x,b.mesh.position.y,b.mesh.position.z,b.mesh.rotation.x,b.mesh.rotation.y,b.mesh.rotation.z]),
      ledges:this.fragile.filter(f=>f.timer>=0||f.fallen).slice(0,256).map(f=>[f.col.minX,f.col.minZ,f.fallen?-2:f.timer])};
  }
  public applyLooseState(state:{books:number[][];ledges:number[][];mutables:number[][];disturbances:number[][]}):void {
    const disturbanceKey=(paper:boolean,x:number,y:number,z:number)=>`${paper}:${x},${y},${z}`;
    const active=new Set(state.disturbances.map(v=>disturbanceKey(Boolean(v[0]),v[1],v[2],v[3])));
    for(let i=this.disturbances.length-1;i>=0;i--) {const d=this.disturbances[i],p=d.group.position;if(!active.has(disturbanceKey(d.paper,p.x,p.y,p.z))){this.scene.remove(d.group);this.disturbances.splice(i,1);}}
    for(const v of state.disturbances) {
      let d=this.disturbances.find(d=>disturbanceKey(d.paper,d.group.position.x,d.group.position.y,d.group.position.z)===disturbanceKey(Boolean(v[0]),v[1],v[2],v[3]));
      if(!d){this.showDisturbance({paper:Boolean(v[0]),x:v[1],y:v[2],z:v[3],yaw:v[4]});d=this.disturbances.at(-1);}
      if(d)d.age=v[5];
    }
    for(const v of state.mutables) {
      this.mutableJournal?.set(`${v[0]},${v[1]}`,Boolean(v[2]));
      for(const chunk of this.nearChunks.values())for(const m of chunk.mutables)if(Math.abs(m.posA.x-v[0])<.001&&Math.abs(m.posA.z-v[1])<.001)this.setMutableState(m,Boolean(v[2]));
    }
    while(this.projectiles.length>state.books.length) this.scene.remove(this.projectiles.pop()!.mesh);
    state.books.forEach((values,i)=>{
      if(!this.projectiles[i]) {
        const mesh=new THREE.Mesh(this.centerBoxGeo,this.bookPropMat);mesh.scale.set(.19,.055,.28);this.scene.add(mesh);
        this.projectiles.push({mesh,velocity:new THREE.Vector3(),age:0,returning:false,sleeping:true});
      }
      const mesh=this.projectiles[i].mesh;mesh.position.fromArray(values);mesh.rotation.set(values[3],values[4],values[5]);
    });
    for(const v of state.ledges)if(v[2]===-2)this.brokenLedges.add(`${v[0]},${v[1]}`);
    for(const v of state.ledges) for(const f of this.fragile) {
      if(Math.abs(f.col.minX-v[0])>.001||Math.abs(f.col.minZ-v[1])>.001) continue;
      if(v[2]===-2)this.brokenLedges.add(`${v[0]},${v[1]}`);
      if(v[2]===-2&&!f.fallen) {f.fallen=true;f.mesh.visible=false;this.removeColliderFromGrid(f.col);}
      else if(!f.fallen) {f.timer=v[2];f.mesh.rotation.z=.025+(1.25-f.timer)*.06;}
    }
  }
  public throwBook(origin: THREE.Vector3, direction: THREE.Vector3, returning = false): void {
    if(this.personalColliders&&origin.x>399900)return;
    if(this.coopRole==='guest') {if(!returning) this.onCoopAction?.({kind:'throw',origin:origin.toArray(),direction:direction.toArray()});return;}
    if (this.projectiles.length >= 24 || (!returning && this.bookThrowCooldown > 0)) return;
    if (!returning) this.bookThrowCooldown = .55;
    const mesh = new THREE.Mesh(this.centerBoxGeo, this.bookPropMat);
    mesh.scale.set(.19, .055, .28);
    mesh.position.copy(origin).addScaledVector(direction, .65);
    this.scene.add(mesh);
    this.projectiles.push({mesh, velocity: direction.clone().multiplyScalar(returning ? 9 : 12).add(new THREE.Vector3(0, 1.7, 0)), age: 0, returning});
    if (!returning) {
      this.sound.playBookThrow();
      if (Math.random() < .14) this.returnThrows.push({delay: 2.2 + Math.random() * 1.8, origin: origin.clone().addScaledVector(direction, 16), target: origin.clone()});
    }
  }

  public stepOnFragileLedge(pos: THREE.Vector3): void {
    if(this.coopRole==='guest') {this.onCoopAction?.({kind:'ledge',position:pos.toArray()});return;}
    for (const f of this.fragile) {
      const c = f.col;
      if (f.timer < 0 && !f.fallen && Math.abs(pos.y - c.maxY) < .18 && pos.x >= c.minX && pos.x <= c.maxX && pos.z >= c.minZ && pos.z <= c.maxZ) {
        f.timer = 1.25;
        this.sound.playLedgeCrack(0);
      }
    }
  }

  private updateLooseObjects(dt: number, player: THREE.Vector3, right: THREE.Vector3): void {
    this.bookThrowCooldown = Math.max(0, this.bookThrowCooldown - dt);
    for (let i = this.returnThrows.length - 1; i >= 0; i--) {
      const r = this.returnThrows[i]; r.delay -= dt;
      if (r.delay <= 0) { this.throwBook(r.origin, r.target.clone().sub(r.origin).normalize(), true); this.returnThrows.splice(i, 1); }
    }
    for (const f of this.fragile) {
      if (f.timer < 0 || f.fallen) continue;
      f.timer -= dt;
      f.mesh.rotation.z = .025 + (1.25 - f.timer) * .06;
      if (f.timer <= 0) {
        f.fallen = true;
        this.brokenLedges?.add(`${f.col.minX},${f.col.minZ}`);
        this.removeColliderFromGrid(f.col);
        f.mesh.visible = false;
        this.sound.playLedgeCollapse(clamp(f.mesh.position.clone().sub(player).normalize().dot(right), -1, 1));
        for (let j = 0; j < 5; j++) this.throwBook(f.mesh.position, new THREE.Vector3(Math.random() - .5, -.6, Math.random() - .5).normalize(), true);
      }
    }
    // Substeps keep small books from tunnelling through the narrow shelf crowns.
    const steps = Math.max(1, Math.ceil(dt / .008));
    const h = dt / steps;
    const candidates: AABBCollider[] = [];
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const b = this.projectiles[i]; b.age += dt;
      if(b.sleeping) {
        const p=b.mesh.position;
        this.queryCollidersNear(p.x-.1,p.x+.1,p.z-.1,p.z+.1,candidates);
        if(!candidates.some(c=>p.x+.1>=c.minX&&p.x-.1<=c.maxX&&p.z+.1>=c.minZ&&p.z-.1<=c.maxZ&&Math.abs(p.y-.04-c.maxY)<.025)) b.sleeping=false;
      }
      for (let k = 0; k < steps && !b.sleeping; k++) {
        const prev = b.mesh.position.clone();
        b.velocity.y -= 15 * h;
        b.mesh.position.addScaledVector(b.velocity, h);
        const p = b.mesh.position;
        this.queryCollidersNear(p.x - .15, p.x + .15, p.z - .15, p.z + .15, candidates);
        for (const c of candidates) {
          if (p.x + .1 < c.minX || p.x - .1 > c.maxX || p.z + .1 < c.minZ || p.z - .1 > c.maxZ || p.y + .04 < c.minY || p.y - .04 > c.maxY) continue;
          const speed = b.velocity.length();
          p.copy(prev);
          if (prev.y >= c.maxY) {
            b.velocity.y = Math.abs(b.velocity.y) * .32;
            if(speed < .9) {
              p.y=c.maxY+.04; b.velocity.set(0,0,0); b.sleeping=true;
              b.mesh.rotation.set(0,b.mesh.rotation.y,0);
            }
          }
          else if (prev.x < c.minX || prev.x > c.maxX) b.velocity.x *= -.45;
          else b.velocity.z *= -.45;
          b.velocity.multiplyScalar(.78);
          if (speed > 1.3) {
            this.sound.playBookImpact(p.clone().sub(player).normalize().dot(right), p.distanceTo(player), speed, b.returning);
            this.onSharedImpact?.({kind:'impact',x:p.x,y:p.y,z:p.z,speed,returning:b.returning});
          }
          break;
        }
      }
      if(!b.sleeping) {const spin=Math.min(1,b.velocity.length()/3); b.mesh.rotation.x += dt * 4*spin; b.mesh.rotation.z += dt * 2.7*spin;}
      if (b.age > 14 || b.mesh.position.y < -100) { this.scene.remove(b.mesh); this.projectiles.splice(i, 1); }
    }
  }

  private buildZoneDetails(group: THREE.Group, colliders: AABBCollider[], plaques: SwayingPlaque[], gx0: number, gz0: number): void {
    const batches = new Map<THREE.Material, THREE.Mesh[]>();
    // Thin horizontal cross-sections approximate an oriented solid, not its enclosing AABB.
    const tiltedSolid=(mesh:THREE.Mesh)=>{
      const sx=mesh.scale.x,sy=mesh.scale.y,sz=mesh.scale.z,a=mesh.rotation.z;
      const ca=Math.cos(a),sa=Math.sin(a),height=Math.abs(ca)*sy+Math.abs(sa)*sx;
      for(let h=-height/2;h<height/2;h+=.12) {
        const lo=Math.max(-height/2,h),hi=Math.min(height/2,h+.12),yy=(lo+hi)/2;
        const xs:number[]=[];
        for(const sign of [-1,1]) {
          if(Math.abs(ca)>.0001) {const x=(sign*sx/2-sa*yy)/ca;const ly=-sa*x+ca*yy;if(Math.abs(ly)<=sy/2+.001)xs.push(x);}
          if(Math.abs(sa)>.0001) {const x=(ca*yy-sign*sy/2)/sa;const lx=ca*x+sa*yy;if(Math.abs(lx)<=sx/2+.001)xs.push(x);}
        }
        if(xs.length<2)continue;
        const col:AABBCollider={minX:mesh.position.x+Math.min(...xs),maxX:mesh.position.x+Math.max(...xs),minY:mesh.position.y+lo,maxY:mesh.position.y+hi,minZ:mesh.position.z-sz/2,maxZ:mesh.position.z+sz/2,surface:'wood',climbable:true};
        colliders.push(col);this.insertColliderIntoGrid(col);
      }
    };
    const box = (x: number, y: number, z: number, sx: number, sy: number, sz: number, mat: THREE.Material, solid = false) => {
      if (solid) {
        const col: AABBCollider = {minX:x-sx/2,maxX:x+sx/2,minY:y-sy/2,maxY:y+sy/2,minZ:z-sz/2,maxZ:z+sz/2,surface:'wood',climbable:true};
        colliders.push(col); this.insertColliderIntoGrid(col);
      }
      const mesh = new THREE.Mesh(this.centerBoxGeo, mat); mesh.position.set(x,y,z); mesh.scale.set(sx,sy,sz); group.add(mesh); return mesh;
    };
    for (let z = 1; z < CHUNK_CELLS; z += 3) for (let x = 1; x < CHUNK_CELLS; x += 3) {
      const gx = gx0 + x, gz = gz0 + z, c = this.evaluateGridCell(gx,gz);
      const wx = gx * GRID_PITCH, wz = FIRST_ROW_Z + gz * GRID_PITCH;
      const h = hash2i(gx,gz,this.seed + 945);
      if (c.zoneId === 'paper_bindery' && c.occupied && !c.pierceCeiling && !nearMainRoute(gx,gz,2) && !c.mainRoute) {
        // Oversized uncut paper: many offset thin layers, never cylinder placeholders.
        for(let layer=0;layer<7;layer++) {
          const sheet=box(wx+Math.sin(layer*2.7+h)*.06,c.topY+.045+layer*.085,wz+Math.cos(layer+h)*.04,1.35,.09,.95,this.paperEdgeMat,true);
          sheet.rotation.y=(layer%2 ? 1:-1)*.018;
        }
        const topSheet=new THREE.Mesh(this.paperSheetGeo,this.paperMat);
        topSheet.position.set(wx,c.topY+.61,wz);
        topSheet.rotation.set(-Math.PI/2,.025,.02);topSheet.scale.set(1.1,.46,.5);
        group.add(topSheet);
        box(wx+1.7,c.topY+.35,wz,.65,.7,1.1,this.ironMat,true);
        box(wx+1.7,c.topY+1.65,wz,.65,.13,1.1,this.ironMat,true);
        const pivot=new THREE.Group();pivot.position.set(wx,c.topY+7+h*2,wz);group.add(pivot);
        for(let j=0;j<3;j++) {
          const sheet=new THREE.Mesh(this.paperSheetGeo,this.paperMat);
          sheet.position.set(j*.75-.75,-1.2,j*.12);sheet.rotation.y=(j-1)*.25;
          pivot.add(sheet);
        }
        plaques.push({pivot,phase:h*6.28});
      }
      if (c.zoneId === 'reading_amphitheater' && c.occupied && !nearMainRoute(gx,gz,2) && !c.mainRoute) {
        box(wx,c.topY+.78,wz,1.5,.12,.55,this.woodMat,true);
        box(wx,c.topY+.4,wz,.12,.8,.4,this.woodMat,true);
        box(wx,c.topY+1,wz,.035,.4,.035,this.ironMat);
        box(wx,c.topY+1.24,wz,.42,.12,.22,this.ironMat);
      }
      if (c.zoneId === 'monolith_collapse' && c.occupied && !c.pierceCeiling && h > .65 && !nearMainRoute(gx,gz,3) && !c.mainRoute) {
        // Leaning upper masses stop well above the traversable crowns; no false AABB walls.
        const m = box(wx,c.topY+26,wz,3.8,34,4.2,this.bookcaseMat);
        m.rotation.z = (.244 + h*.28) * (h > .82 ? 1 : -1);
        // Foot of the leaning mass rests on a full-depth book foundation.
        const half=Math.abs(Math.cos(m.rotation.z))*17+Math.abs(Math.sin(m.rotation.z))*1.9;
        m.position.y=c.topY+half;
        box(wx,c.topY-4,wz,22,8,5,this.bookcaseMat,true);
        tiltedSolid(m);
      }
      if (!nearMainRoute(gx,gz,3) && !c.mainRoute && c.occupied && !c.pierceCeiling && !c.widePlatform && c.orientation === 'Z' && !this.evaluateGridCell(gx + 1, gz).occupied && h < .16 && Math.hypot(wx,wz) > 48) {
        const mesh = box(wx+.8,c.topY-.07,wz, .85,.12,.62,this.woodMat);
        mesh.rotation.z=.025; // weathered, visibly sagging cantilever, not a bridge
        const col: AABBCollider = {minX:wx+.38,maxX:wx+1.22,minY:c.topY-.14,maxY:c.topY,minZ:wz-.31,maxZ:wz+.31,surface:'wood',climbable:true};
        colliders.push(col); this.insertColliderIntoGrid(col);
        const fallen=this.brokenLedges?.has(`${col.minX},${col.minZ}`)??false;
        if(fallen){mesh.visible=false;this.removeColliderFromGrid(col);}
        this.fragile.push({mesh,col,timer:fallen?0:-1,fallen,homeY:c.topY});
      }
    }
    // Architectural identity is expressed in large masses and negative space.
    // Main crowns are kept furniture-free; all decorative overhangs clear them.
    const midGx=gx0+6, midGz=gz0+6, mid=this.evaluateGridCell(midGx,midGz);
    const mx=midGx*GRID_PITCH,mz=FIRST_ROW_Z+midGz*GRID_PITCH,y=mid.topY;
    if(mid.zoneId==='enclosed_portals') {
      for(let k=-1;k<=1;k++) box(mx+k*5.7,y+4.8,mz,1.2,1.1,CHUNK_SIZE,this.bookcaseMat);
    } else if(mid.zoneId==='lattice_canopy') {
      for(let k=-1;k<=1;k++) {box(mx+k*7,y+12,mz,.45,.65,CHUNK_SIZE,this.woodMat);box(mx,y+16,mz+k*7,CHUNK_SIZE,.65,.45,this.woodMat);}
    } else if(mid.zoneId==='vertigo_canyon') {
      // A narrow shelf canyon opens sideways onto a much larger, visible volume.
      box(mx-9,y+18,mz,1.6,36,CHUNK_SIZE-6,this.bookcaseMat,true);
      box(mx+9,y+18,mz,1.6,36,CHUNK_SIZE-6,this.bookcaseMat,true);
    } else if(mid.zoneId==='pale_birch_vault') {
      for(let k=-1;k<=1;k++) {box(mx+k*6,y+10,mz,.35,.4,CHUNK_SIZE,this.woodMat);box(mx,y+10,mz+k*6,CHUNK_SIZE,.4,.35,this.woodMat);}
    } else if(mid.zoneId==='cathedral_atrium') {
      for(const side of [-1,1]) box(mx+side*9,y+17,mz,1.4,34,1.4,this.bookcaseMat,true);
      box(mx,y+32,mz,19,.8,1.5,this.bookcaseMat);
    } else if(mid.zoneId==='tilted_subsidence') {
      for(const side of [-1,1]) {const rib=box(mx+side*9,y+10,mz,.8,18,1.2,this.bookcaseMat);rib.rotation.z=side*.16;rib.position.y=y+Math.cos(.16)*9+Math.sin(.16)*.4;box(mx+side*9,y-4,mz,5,8,2,this.bookcaseMat,true);tiltedSolid(rib);}
    } else if(mid.zoneId==='catalog_well') {
      for(let k=-1;k<=1;k++) box(mx+k*6,y+6,mz,.9,1.4,CHUNK_SIZE,this.catalogMat);
    } else if(mid.zoneId==='fluorescent_void') {
      for(let k=-1;k<=1;k++) box(mx,y+8,mz+k*7,CHUNK_SIZE,1.2,.55,this.bookcaseMat);
    }
    // Visible book-built risers on the traversable upper terraces. Tops remain
    // flush with the physical crown, so the new dressing cannot trip the player.
    for(let z=0;z<CHUNK_CELLS;z++) for(let x=0;x<CHUNK_CELLS;x++) {
      const gx=gx0+x,gz=gz0+z;
      if(!isMainRoute(gx,gz)||upperTierHeight(gx,gz)<.5) continue;
      const c=this.evaluateGridCell(gx,gz);
      if(!c.mainRoute) continue;
      const alongZ=mod(gx,24)===0;
      for(let j=0;j<8;j++) {
        const book=box(gx*GRID_PITCH+(alongZ?(j-3.5)*.32:0),c.topY-.065,FIRST_ROW_Z+gz*GRID_PITCH+(alongZ?0:(j-3.5)*.32),.13,alongZ?.30:.45,alongZ?.45:.30,this.bookPropMat);
        book.rotation.z=Math.PI/2; // cloth cover faces upward, page layers form the riser
      }
    }
    const room=sampleAnomalyRoom(gx0+6,gz0+6,this.seed);
    if(room && room.gx>=gx0 && room.gx<gx0+CHUNK_CELLS && room.gz>=gz0 && room.gz<gz0+CHUNK_CELLS) {
      const base=this.evaluateGridCell(room.gx,room.gz).topY;
      const rx=room.gx*GRID_PITCH,rz=FIRST_ROW_Z+room.gz*GRID_PITCH;
      // Only static, high structures: the player's floor is never shifted.
      for(let i=0;i<7;i++) {
        const angle=i/7*Math.PI*2;
        const bx=rx+Math.cos(angle)*8,bz=rz+Math.sin(angle)*8;
        const mass=box(bx,base+11+i*.6,bz,2.1,9,2.1,this.bookcaseMat);
        if(room.kind==='convergence') {mass.rotation.z=Math.cos(angle)*.48;mass.rotation.x=Math.sin(angle)*.48;}
        else if(room.kind==='suspended_angles') {mass.rotation.set(i*.18,.3+i*.4,.35);}
        else {mass.rotation.x=Math.PI;box(bx,base+7,bz,2.7,.15,1.0,this.woodMat);box(bx,base+8,bz,.2,2,.7,this.woodMat);}
      }
      box(rx,base+18,rz,20,.6,20,this.ceilingMat);
      for(let j=0;j<5;j++) {
        const sheet=new THREE.Mesh(this.paperSheetGeo,this.paperMat);
        sheet.position.set(rx+(j-2)*2.2,base+6+j*.3,rz+4);
        sheet.rotation.y=j*.35;group.add(sheet); // deliberately no sway registration
      }
    }

    // Static desk/press/monolith parts share geometry and material: one draw per
    // material rather than hundreds of individual objects in each loaded area.
    const dynamic = new Set(this.fragile.map(f => f.mesh));
    for (const child of [...group.children]) {
      if (!(child instanceof THREE.Mesh) || child instanceof THREE.InstancedMesh || child.geometry !== this.centerBoxGeo || dynamic.has(child)) continue;
      const mat = child.material as THREE.Material;
      const list = batches.get(mat) || []; list.push(child); batches.set(mat,list);
    }
    for (const [mat, list] of batches) {
      const inst = new THREE.InstancedMesh(this.centerBoxGeo, mat, list.length);
      list.forEach((m,i) => { m.updateMatrix(); inst.setMatrixAt(i,m.matrix); group.remove(m); });
      inst.instanceMatrix.needsUpdate = true; group.add(inst);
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
    if(this.personalColliders&&minX>399900){for(const c of this.personalColliders)if(c.maxX>=minX&&c.minX<=maxX&&c.maxZ>=minZ&&c.minZ<=maxZ)out.push(c);return;}
    if(this.proceduralCollision&&Number.isFinite(this.seed)){
      for(const layout of spacesInBounds(minX-6,maxX+6,minZ-6,maxZ+6,this.seed)){
        let list=this.volumeColliderCache.get(layout);
        if(!list){list=[];
          for(const v of layout.volumes){
            if(v.role==='fragile'||(!v.solid&&!['book','catalog','pale'].includes(v.material)))continue;
            for(const offset of [0,-96])list.push({minX:v.x-v.w/2,maxX:v.x+v.w/2,minY:v.y-v.h/2+offset,maxY:v.y+v.h/2+offset,minZ:v.z-v.d/2,maxZ:v.z+v.d/2,surface:v.material==='stone'?'marble':'wood',climbable:true,procedural:true,periodicRoof:offset!==0&&v.role==='roof'});
          }this.volumeColliderCache.set(layout,list);
        }
        for(const c of list)if(c.maxX>=minX&&c.minX<=maxX&&c.maxZ>=minZ&&c.minZ<=maxZ)out.push(c);
      }
    }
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
          if (!(this.proceduralCollision&&c.procedural) && out.indexOf(c) === -1) {
            out.push(c);
          }
        }
      }
    }
  }

  private removeNearChunk(chunk: NearChunkData): void {
    this.fragile = this.fragile.filter(f => f.mesh.parent !== chunk.group);
    for (const col of chunk.colliders) {
      this.removeColliderFromGrid(col);
    }
    this.disposeGroupInstanced(chunk.group);
    this.scene.remove(chunk.group);
  }

  private disposeGroupInstanced(grp: THREE.Group): void {
    const shared = new Set<THREE.BufferGeometry>([this.topAlignedBoxGeo, this.bottomAlignedBoxGeo, this.centerBoxGeo, this.paperSheetGeo]);
    const disposed = new Set<THREE.BufferGeometry>();
    grp.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) obj.dispose();
      if (obj instanceof THREE.Mesh) {
        if (!shared.has(obj.geometry) && !disposed.has(obj.geometry)) {
          obj.geometry.dispose(); disposed.add(obj.geometry);
        }
        if (obj.userData.ownsMaterial) {
          for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) mat.dispose();
        }
      } else if (obj instanceof THREE.Sprite) obj.material.dispose();
    });
  }

  public registerInitialColliders(): void {
    for (const col of this.entranceColliders) {
      this.insertColliderIntoGrid(col);
    }
  }
}

function superCzOffset(startGz: number, lz: number): number {
  return startGz + lz;
}
