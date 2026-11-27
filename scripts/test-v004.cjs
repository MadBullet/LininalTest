const {buildSync} = require('esbuild');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const code = buildSync({stdin:{contents:`export {WorldGenerator} from './src/world/WorldGenerator'; export {PlayerController} from './src/player/PlayerController'; export {sampleZoneAt, ZONE_PROFILES} from './src/world/ZoneSystem';`,resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text;
const mod = {exports:{}};
vm.runInNewContext(code,{module:mod,exports:mod.exports,require,console,Math,performance});
const {WorldGenerator,PlayerController,sampleZoneAt,ZONE_PROFILES}=mod.exports;
const THREE=require('three');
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
 assert(p.velocity.length()<=speed+1e-7,`wallrun accelerated: ${speed} -> ${p.velocity.length()}`);
}
// Fragile ledge must disappear from the live spatial hash after its warning delay.
const col={minX:0,maxX:1,minZ:0,maxZ:1,minY:-.1,maxY:0};
const mesh=new THREE.Mesh();
Object.assign(world,{fragile:[{mesh,col,timer:-1,fallen:false}],spatialGrid:new Map(),spatialCellSize:4,projectiles:[],returnThrows:[],sound:{playLedgeCrack(){},playLedgeCollapse(){}},throwBook(){}});
world.insertColliderIntoGrid(col);world.stepOnFragileLedge(new THREE.Vector3(.5,0,.5));
assert.equal(world.fragile[0].timer,1.25);
world.updateLooseObjects(1.26,new THREE.Vector3(),new THREE.Vector3(1,0,0));
const out=[];world.queryCollidersNear(0,1,0,1,out);assert.equal(out.length,0);assert.equal(mesh.visible,false);
console.log('PASS: 12 zones, finite geometry samples, non-accelerating horizontal wallrun, live ledge removal',counts);

for (const speed of [2, 3.5, 4.85, 6.2]) {
 const p=Object.create(PlayerController.prototype);
 Object.assign(p,{wallrunMode:'vertical',wallrunTimer:.2,wallrunMaxDuration:.92,currentEyeH:1.6,standingEyeH:1.6,wallNormalX:1,wallNormalZ:0,velocity:new THREE.Vector3(0,speed,0),wallStepAccum:0,jumpBufferTimer:0,moveAndCollide(){},tryLedgeMantle(){},sound:{playWallJump(){}}});
 p.stepActiveWallrun(.008,1,0,1);
 assert(p.velocity.length() <= speed, 'vertical acceleration');
 p.jumpBufferTimer=.1; p.stepActiveWallrun(.008,1,0,1);
 assert(Math.hypot(p.velocity.x,p.velocity.z)<=6.2,'walljump cap');
}
console.log('PASS: vertical deceleration and capped vertical-wall kick');
