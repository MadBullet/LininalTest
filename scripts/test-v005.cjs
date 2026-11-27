const assert=require('node:assert/strict');
const {WorldGenerator,THREE,SoundEngine,createAtmosphereUniforms,createPaperTextures,isMainRoute,nearMainRoute,upperTierHeight,sampleArchitecture,sampleAnomalyRoom,PresenceDirector,ZONE_PROFILES}=require('./test-v004.cjs');
const world=Object.create(WorldGenerator.prototype);
Object.assign(world,{seed:12481,ceilingHolePos:{active:false}});
let routes=0,maxStep=0;
for(const seed of [91,12481,50441]) {
 world.seed=seed;
 for(let axis=0;axis<2;axis++)for(const lane of [-96,-24,0,24,96])for(let t=-220;t<220;t++) {
  const gx=axis===0?lane:t,gz=axis===0?t:lane;
  const nx=gx+(axis===1?1:0),nz=gz+(axis===0?1:0);
  const a=world.evaluateGridCell(gx,gz),b=world.evaluateGridCell(nx,nz);
  // The marble terrace is a separate permanent collider, not a grid cell.
  if(a.zoneId==='entrance_amber'&&!a.occupied||b.zoneId==='entrance_amber'&&!b.occupied)continue;
  assert(a.mainRoute&&a.occupied&&!a.pierceCeiling&&a.widePlatform,`broken route ${gx},${gz}`);
  assert.equal(a.slideBeamBottomY,null);
  const step=Math.abs(a.topY-b.topY);maxStep=Math.max(maxStep,step);
  assert(step<=.28,`unwalkable route step ${seed} ${gx},${gz}: ${step}`);
  assert(a.ceilingBottomY===null||a.ceilingBottomY-a.topY>2.4,'route ceiling too low');
  routes++;
 }
}
const fingerprints=new Set();
for(const zone of Object.keys(ZONE_PROFILES).filter(z=>z!=='entrance_amber')){
 const cells=[];
 for(let x=0;x<24;x++)for(let z=0;z<24;z++)cells.push(sampleArchitecture(zone,x,z));
 fingerprints.add(JSON.stringify(cells));
}
assert.equal(fingerprints.size,11,'zones share identical structural grammar');
for(const edges of [false,true]) {
 const p=createPaperTextures(4,edges);
 assert.equal(p.map.image.width,512);assert.equal(p.normalMap.image.width,512);
 const bytes=p.map.image.data;let min=255,max=0;
 for(let i=0;i<bytes.length;i+=4){min=Math.min(min,bytes[i]);max=Math.max(max,bytes[i]);assert.equal(bytes[i+3],255);}
 assert(max-min>35,'paper surface lacks detailed variation');
 p.map.dispose();p.normalMap.dispose();p.roughnessMap.dispose();
}
let rng=51;const random=()=>{rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng/4294967296;};
const director=new PresenceDirector(random),seen=new Set();let calm=0,active=0;
for(let t=0;t<2400;t+=.25){const events=director.update(.25,Math.floor(t/3)%2===0);events.forEach(e=>seen.add(e));if(director.intensity<.1)calm++;if(director.intensity>.6)active++;}
assert(calm>active*1.8,'insufficient quiet exploration between waves');
for(const e of ['extra_step','orbit_steps','paper_flutter','book_recede','dust_trace','peripheral'])assert(seen.has(e),'missing event '+e);
const kinds=new Set();let roomCount=0;
for(let x=-20;x<=20;x++)for(let z=-20;z<=20;z++){
 const room=sampleAnomalyRoom(x*96+12,z*96+12,91);
 if(room){assert(room.inside);assert.equal(room.anticipation,1);roomCount++;kinds.add(room.kind);}
}
assert.equal(kinds.size,3);assert(roomCount>100&&roomCount<650,'anomaly rooms not rare enough');
console.log('PASS: primary routes',routes,'max step',maxStep.toFixed(4),'m; 11 unique grammars; detailed paper PBR; calm/wave ratio',(calm/active).toFixed(2),'; anomaly kinds',kinds.size);
// Build real chunks with actual world materials and collider hashing in Node.
const tex=new THREE.Texture();const pbr={map:tex,normalMap:tex,roughnessMap:tex};
const textures={bookcase:pbr,ceilingBooks:pbr,wood:pbr,marble:pbr,bookProp:pbr,catalogCabinet:pbr,paper:pbr,paperEdges:pbr,sectorPlaques:[tex],glowSprite:tex,flashlightCookie:tex,dustMote:tex};
const live=new WorldGenerator(new THREE.Scene(),textures,createAtmosphereUniforms(11.2),new SoundEngine(),91);
let inspected=0;
for(const cz of [-8,-6,-4,0,4]) {
 const chunk=live.buildNearChunk(0,cz);
 // The complete 2.8m primary crown should have solid support and no obstacles
 // above its centreline, regardless of zone or dressing.
 for(let z=cz*12;z<cz*12+12;z++) {
  const c=live.evaluateGridCell(0,z);if(!c.mainRoute)continue;
  const px=0,pz=-4.05+z*1.9;
  const cols=[];live.queryCollidersNear(-1.4,1.4,pz-.1,pz+.1,cols);
  assert(cols.some(b=>b.minX<=-1.39&&b.maxX>=1.39&&b.minZ<=pz&&b.maxZ>=pz&&Math.abs(b.maxY-c.topY)<.03),`no full-width main crown at ${z} top=${c.topY}: ${JSON.stringify(cols.filter(b=>b.minX<=0&&b.maxX>=0&&b.minZ<=pz&&b.maxZ>=pz))}`);
  for(const b of cols) {
   if(b.minX<.20&&b.maxX>-.20&&b.minZ<pz+.2&&b.maxZ>pz-.2)
    assert(!(b.minY<c.topY+1.8&&b.maxY>c.topY+.29),'main route blocked by furniture/wall');
  }
  inspected++;
 }
 live.removeNearChunk(chunk);
}
assert(inspected>30);
console.log('PASS: real chunk generation and primary-crown width/centreline clearance at',inspected,'samples');
// Walk a generated primary avenue without Space, mantle, wallrun, or a fall reset.
const {PlayerController}=require('./test-v004.cjs');
const chunks=[];
for(let cz=-12;cz<=-1;cz++)chunks.push(live.buildNearChunk(0,cz));
const start=live.evaluateGridCell(0,-12);
const walker=Object.create(PlayerController.prototype);
Object.assign(walker,{feetPos:new THREE.Vector3(0,start.topY,-4.05-12*1.9),velocity:new THREE.Vector3(0,0,-3.65),radius:.23,grounded:true,nearbyColliders:[],fallPhase:'none',wallrunMode:'none'});
for(let i=0;i<7300;i++){
 const p=walker.feetPos;
 live.queryCollidersNear(p.x-1.75,p.x+1.75,p.z-1.75,p.z+1.75,walker.nearbyColliders);
 walker.velocity.z=-3.65;walker.velocity.y-=19.6/120;
 walker.moveAndCollide(1/120,1.8);
 const gz=Math.round((p.z+4.05)/1.9),expected=live.evaluateGridCell(0,gz).topY;
 assert(Math.abs(p.y-expected)<.55,`walking avenue lost support at ${gz}: ${p.y}/${expected}`);
}
assert(walker.feetPos.z<-245,'walking route was blocked');
for(const c of chunks)live.removeNearChunk(c);
console.log('PASS: walked', (7300/120*3.65).toFixed(1),'metres of real primary shelf avenue without jumping');

world.ceilingHolePos={active:true,x:0,z:-4.05-48*1.9};
const fallHole=world.evaluateGridCell(0,-48);
assert.equal(fallHole.ceilingBottomY,null,'new architecture sealed the recursive fall hole');
assert.equal(fallHole.hasOpenLatticeTruss,false);
console.log('PASS: recursive-fall ceiling aperture survives architectural overrides');

let clearances=0;
for(const cx of [-8,-4,2,4,8]) {
 const chunk=live.buildNearChunk(cx,0);
 for(let gx=cx*12;gx<cx*12+12;gx++) {
  const c=live.evaluateGridCell(gx,0);if(!c.mainRoute)continue;
  const px=gx*1.9,pz=-4.05,cols=[];
  live.queryCollidersNear(px-.25,px+.25,pz-1.4,pz+1.4,cols);
  for(const lateral of [-1.1,0,1.1])for(const b of cols) {
   if(b.minX<px+.23&&b.maxX>px-.23&&b.minZ<pz+lateral+.23&&b.maxZ>pz+lateral-.23)
    assert(!(b.minY<c.topY+1.8&&b.maxY>c.topY+.29),'horizontal route side blocked');
  }
  clearances++;
 }
 live.removeNearChunk(chunk);
}
console.log('PASS: full-body horizontal avenue clearance at',clearances,'samples, including both sides of the 2.8m crown');
