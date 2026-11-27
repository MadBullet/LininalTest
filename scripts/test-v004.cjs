const {buildSync} = require('esbuild');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const code = buildSync({stdin:{contents:`export * as THREE from 'three'; export {createAtmosphereUniforms} from './src/graphics/AtmosphereShader'; export {SoundEngine} from './src/audio/SoundEngine'; export {createPaperTextures} from './src/graphics/ProceduralTextures'; export * from './src/world/LibraryLayout'; export {PresenceDirector} from './src/world/PresenceDirector'; export {WorldGenerator} from './src/world/WorldGenerator'; export {PlayerController} from './src/player/PlayerController'; export {sampleZoneAt, ZONE_PROFILES} from './src/world/ZoneSystem';`,resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text;
const mod = {exports:{}};
const windowListeners = new Map();
const documentListeners = new Map();
vm.runInNewContext(code,{window:{innerWidth:640,innerHeight:420,devicePixelRatio:1,addEventListener(name,fn){windowListeners.set(name,fn);}},document:{addEventListener(name,fn){documentListeners.set(name,fn);}},module:mod,exports:mod.exports,require,console,Math,performance});
const {WorldGenerator,PlayerController,sampleZoneAt,ZONE_PROFILES}=mod.exports;
const THREE=mod.exports.THREE;
const counts={};
const world=Object.create(WorldGenerator.prototype);
Object.assign(world,{seed:12481,ceilingHolePos:{active:false}});
for(let z=-700;z<=700;z+=7)for(let x=-700;x<=700;x+=7){
 const c=world.evaluateGridCell(x,z);counts[c.zoneId]=(counts[c.zoneId]||0)+1;
 assert(Number.isFinite(c.topY));assert(c.ceilingBottomY===null||Number.isFinite(c.ceilingBottomY));
}
assert.equal(Object.keys(ZONE_PROFILES).length,12);
for(const id of Object.keys(ZONE_PROFILES))assert(counts[id]>0,id+' missing');
for(const speed of [1,2,3.5,4.85,6.2])for(let t=.01;t<1.2;t+=.05){
 const p=Object.create(PlayerController.prototype);
 Object.assign(p,{wallrunMode:'horizontal',wallrunTimer:t,wallrunMaxDuration:1.8,wallEntrySpeed:speed,currentEyeH:1.6,standingEyeH:1.6,wallTangentX:1,wallTangentZ:0,wallNormalX:0,wallNormalZ:1,velocity:new THREE.Vector3(),wallStepAccum:0,jumpBufferTimer:0,feetPos:new THREE.Vector3(),sound:{playWallrunStep(){}},moveAndCollide(){},tryDirectMantle(){},nearbyColliders:[]});
 p.stepActiveWallrun(.001,1,0,1);
 assert(p.velocity.length()<=6.2+1e-7,`wallrun accelerated: ${speed} -> ${p.velocity.length()}`);
}
// Fragile ledge must disappear from the live spatial hash after its warning delay.
const col={minX:0,maxX:1,minZ:0,maxZ:1,minY:-.1,maxY:0};
const mesh=new THREE.Mesh();
Object.assign(world,{fragile:[{mesh,col,timer:-1,fallen:false}],spatialGrid:new Map(),spatialCellSize:4,projectiles:[],returnThrows:[],sound:{playLedgeCrack(){},playLedgeCollapse(){}},throwBook(){}});
world.insertColliderIntoGrid(col);world.stepOnFragileLedge(new THREE.Vector3(.5,0,.5));
assert.equal(world.fragile[0].timer,1.25);
world.updateLooseObjects(1.26,new THREE.Vector3(),new THREE.Vector3(1,0,0));
const out=[];world.queryCollidersNear(0,1,0,1,out);assert.equal(out.length,0);assert.equal(mesh.visible,false);
console.log('PASS: 12 zones, finite geometry samples, sprint-capped assisted horizontal wallrun, live ledge removal',counts);

for (const speed of [2, 3.5, 4.85, 6.2]) {
 const p=Object.create(PlayerController.prototype);
 Object.assign(p,{wallrunMode:'vertical',wallrunTimer:.2,wallrunMaxDuration:1.25,feetPos:new THREE.Vector3(),verticalEntryY:0,currentEyeH:1.6,standingEyeH:1.6,wallNormalX:1,wallNormalZ:0,velocity:new THREE.Vector3(0,speed,0),wallStepAccum:0,jumpBufferTimer:0,moveAndCollide(){},tryLedgeMantle(){},sound:{playWallJump(){}}});
 p.stepActiveWallrun(.008,1,0,1);
 assert(p.velocity.length() <= speed, 'vertical acceleration');
 p.jumpBufferTimer=.1; p.stepActiveWallrun(.008,1,0,1);
 assert(Math.hypot(p.velocity.x,p.velocity.z)<=6.2,'walljump cap');
}
console.log('PASS: vertical deceleration and capped vertical-wall kick');

// Generate real detail meshes and collider hashes, then exercise the player inside
// the table footprint standing/crouched and verify an obstructed stand-up.
const detailsWorld=Object.create(WorldGenerator.prototype);
const material=new THREE.MeshStandardMaterial();
Object.assign(detailsWorld,{centerBoxGeo:new THREE.BoxGeometry(1,1,1),woodMat:material,ironMat:material,bookcaseMat:material,ceilingMat:material,catalogMat:material,bookPropMat:material,fragile:[],seed:91,spatialGrid:new Map(),spatialCellSize:4});
detailsWorld.evaluateGridCell=()=>({zoneId:'reading_amphitheater',occupied:true,topY:0,pierceCeiling:false,widePlatform:true});
const group=new THREE.Group(), cols=[];
const existingInstances=new THREE.InstancedMesh(detailsWorld.centerBoxGeo,material,3);
group.add(existingInstances);
detailsWorld.buildZoneDetails(group,cols,[],6,6);
assert.equal(existingInstances.parent,group,'existing architecture instances must survive furniture batching');
assert.equal(existingInstances.count,3);
assert.equal(cols.length,32,'16 desks must each have a top and support');
assert(group.children.some(m=>m.isInstancedMesh),'static furniture must be batched');
const desk=cols[0];
for (const height of [.55,1.05,1.75]) {
 const p=Object.create(PlayerController.prototype);
 Object.assign(p,{feetPos:new THREE.Vector3((desk.minX+desk.maxX)/2,0,(desk.minZ+desk.maxZ)/2),velocity:new THREE.Vector3(),radius:.23,grounded:true,nearbyColliders:cols,fallPhase:'none',wallrunMode:'none'});
 assert.equal(p.hasOverheadClearance(1.75),false,'tabletop must block standing');
 for(let i=0;i<120;i++) p.moveAndCollide(1/120,height);
 assert([p.feetPos.x,p.feetPos.y,p.feetPos.z,p.velocity.y].every(Number.isFinite),'desk collision created NaN');
 if(height>desk.maxY) assert(p.feetPos.x<desk.minX||p.feetPos.x>desk.maxX||p.feetPos.z<desk.minZ||p.feetPos.z>desk.maxZ,'standing player remained inside table');
}
// Streamed unique geometries/materials are disposed; world-shared geometry stays alive.
let geoFreed=0, matFreed=0, sharedFreed=0;
const unique=new THREE.BoxGeometry(), localMat=new THREE.MeshBasicMaterial();
unique.addEventListener('dispose',()=>geoFreed++);localMat.addEventListener('dispose',()=>matFreed++);
detailsWorld.centerBoxGeo.addEventListener('dispose',()=>sharedFreed++);
const local=new THREE.Mesh(unique,localMat);local.userData.ownsMaterial=true;group.add(local);
detailsWorld.disposeGroupInstanced(group);
assert.equal(geoFreed,1);assert.equal(matFreed,1);assert.equal(sharedFreed,0);
// Vertical travel from the assisted entry velocity is 2..2.5m (without mantle).
for(const speed of [0,3.65,6.2]) {
 const p=Object.create(PlayerController.prototype);let climbed=0;
 Object.assign(p,{wallrunMode:'vertical',wallrunTimer:0,wallrunMaxDuration:1.25,verticalEntryY:0,currentEyeH:1.6,standingEyeH:1.6,wallNormalX:1,wallNormalZ:0,velocity:new THREE.Vector3(0,Math.min(4.8,4.4+speed*.06),0),wallStepAccum:0,jumpBufferTimer:0,feetPos:new THREE.Vector3(),moveAndCollide(dt){this.feetPos.y+=this.velocity.y*dt;climbed=this.feetPos.y;},tryLedgeMantle(){},sound:{playWallrunStep(){}}});
 for(let t=0;t<2&&p.wallrunMode!=='none';t+=1/120)p.stepActiveWallrun(1/120,-1,0,1);
 assert(climbed>=2&&climbed<=2.51,`vertical rise ${climbed}`);
}
// Check seam walkable altitude differences across multiple procedural worlds.
let seams=0;
for(const seed of [91,12481,50441]) {
 Object.assign(world,{seed,ceilingHolePos:{active:false}});
 for(let gz=-160;gz<160;gz+=4)for(let gx=-160;gx<160;gx+=4)for(const [dx,dz] of [[1,0],[0,1]]) {
  const a=world.evaluateGridCell(gx,gz),b=world.evaluateGridCell(gx+dx,gz+dz);
  if(gx*gx+gz*gz<12*12||!a.occupied||!b.occupied||a.pierceCeiling||b.pierceCeiling)continue;
  const insideCascade = (x,z) => z >= -22 && z <= 4 && Math.abs(x) <= 8;
  if (insideCascade(gx,gz)||insideCascade(gx+dx,gz+dz)) continue;
  assert(Math.abs(a.topY-b.topY)<=2.5,`unreachable altitude step: ${seed} ${gx},${gz} (${dx},${dz}) ${a.topY},${b.topY} ${a.zoneId}/${b.zoneId}`);
  if(a.zoneId!==b.zoneId)seams++;
 }
}
assert(seams>0);
console.log('PASS: desk collision/crouch, furniture batching, geometry/material cleanup, 2–2.5m vertical climb, multi-seed altitude seams',seams);
// Repeated chunk load/unload must not retain furniture colliders or fragile refs.
detailsWorld.spatialGrid.clear();
detailsWorld.scene=new THREE.Scene();
for(let n=0;n<20;n++) {
 const streamed=new THREE.Group(), colliderList=[];
 detailsWorld.buildZoneDetails(streamed,colliderList,[],n*12,-n*12);
 detailsWorld.scene.add(streamed);
 assert(detailsWorld.spatialGrid.size>0);
 detailsWorld.removeNearChunk({group:streamed,colliders:colliderList});
 assert.equal(detailsWorld.spatialGrid.size,0,'stale furniture collision bucket');
 assert.equal(detailsWorld.scene.children.length,0,'unloaded chunk remained in scene');
 assert.equal(detailsWorld.fragile.length,0);
}
console.log('PASS: 20 furniture chunk load/unload cycles leave no live colliders or scene references');

// Native-menu protection must not turn crouch+forward into a swallowed W.
const inputPlayer=Object.create(PlayerController.prototype);
Object.assign(inputPlayer,{controlsEnabled:true,keys:new Set(),fallPhase:'none'});
inputPlayer.bindInputs();
for (const control of ['ControlLeft','ControlRight']) {
 windowListeners.get('keydown')({code:control,repeat:false});
 windowListeners.get('keydown')({code:'KeyW',key:'ц',ctrlKey:true,repeat:false});
 assert(inputPlayer.keys.has(control)&&inputPlayer.keys.has('KeyW'),'crouch+forward not delivered');
 windowListeners.get('keyup')({code:'KeyW'});
 windowListeners.get('keyup')({code:control});
 assert.equal(inputPlayer.keys.size,0);
}
const lightPlayer=Object.create(PlayerController.prototype);
Object.assign(lightPlayer,{
 camera:new THREE.PerspectiveCamera(),flashlightSpot:new THREE.SpotLight(),flashlightBounce:new THREE.PointLight(),
 flashlightTarget:new THREE.Object3D(),flashlightCone:new THREE.Object3D(),
 flashLagYaw:0,flashLagPitch:0,yaw:0,pitch:0,focusHeld:false,focusAmount:0,fallPhase:'none',grounded:false,
 sound:{playFlashlight(){},setFlashlightAnomalyBuzz(){}},world:{getAnomalyIntensity(){return 0;}}
});
lightPlayer.toggleFlashlight(true);
assert.equal(lightPlayer.flashlightSpot.intensity,46.5);
assert.equal(lightPlayer.flashlightBounce.intensity,1.8);
lightPlayer.updateFlashlightTransform(1/60);
assert.equal(lightPlayer.flashlightSpot.intensity,46.5,'per-frame update reverted increased brightness');
lightPlayer.focusHeld=true;
lightPlayer.updateFlashlightTransform(10);
assert.equal(lightPlayer.flashlightSpot.intensity,90);
assert.equal(lightPlayer.flashlightSpot.distance,105);
lightPlayer.toggleFlashlight(false);
lightPlayer.updateFlashlightTransform(1/60);
assert.equal(lightPlayer.flashlightSpot.intensity,0);
assert.equal(lightPlayer.flashlightBounce.intensity,0);
assert.equal(lightPlayer.flashlightCone.visible,false);
console.log('PASS: left/right Ctrl+W game input; wide/focus/bounce brightness and full off state');

module.exports=mod.exports;
