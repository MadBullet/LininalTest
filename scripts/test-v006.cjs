const assert=require('node:assert/strict');
const {buildSync}=require('esbuild');
const vm=require('node:vm');
// Preserve movement, input, cleanup, flashlight and real geometry regressions.
const {WorldGenerator,THREE}=require('./test-v004.cjs');
const code=buildSync({stdin:{contents:"export * from './src/world/RegionLayout'; export * from './src/audio/ZoneAmbience';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text;
const mod={exports:{}};vm.runInNewContext(code,{module:mod,exports:mod.exports,require,console,Math});
const {sampleRegion,regionConnections,ZONE_AMBIENCE}=mod.exports;
let halls=0,mazes=0,gaps=0;
for(const seed of [91,12481,50441])for(let rz=-4;rz<=4;rz++)for(let rx=-4;rx<=4;rx++) {
 const cell=sampleRegion(rx*128+64,rz*128+64,seed);
 if(cell.family==='hall')halls++;else mazes++;
 const links=regionConnections(rx,rz,seed),adj=Array.from({length:64},()=>[]);
 for(const key of links){const [a,b]=key.split(':').map(Number);adj[a].push(b);adj[b].push(a);}
 assert(adj.every(n=>n.length>=2),'maze dead-end bay');
 const visited=new Set([0]),queue=[0];while(queue.length)for(const n of adj[queue.shift()])if(!visited.has(n)){visited.add(n);queue.push(n);}
 assert.equal(visited.size,64,'disconnected maze graph');
 for(let i=0;i<128;i++)for(const [x,z] of [[0,i],[127,i],[i,0],[i,127]]) {
  const boundary=sampleRegion(rx*128+x,rz*128+z,seed);assert((boundary.route||boundary.gap)&&!boundary.wall);assert.equal(boundary.height,0);
  if(x===0){const other=sampleRegion(rx*128-1,rz*128+z,seed);assert.equal(boundary.gap,other.gap);assert.equal(boundary.route,other.route);}
 }
 {
  const floors=new Set(),holes=new Set();
  for(let z=0;z<128;z++)for(let x=0;x<128;x++){const s=sampleRegion(rx*128+x,rz*128+z,seed);if(s.route&&!s.wall)floors.add(z*128+x);if(s.gap)holes.add(z*128+x);}
  const reached=new Set([0]),todo=[0];
  while(todo.length){const n=todo.pop(),x=n%128,z=Math.floor(n/128);for(const [dx,dz]of [[1,0],[-1,0],[0,1],[0,-1]]){
   let xx=x+dx,zz=z+dz;if(xx<0||xx>127||zz<0||zz>127)continue;
   if(holes.has(zz*128+xx)){xx+=dx;zz+=dz;}
   const next=zz*128+xx;if(xx<0||xx>127||zz<0||zz>127||!floors.has(next)||reached.has(next))continue;
   reached.add(next);todo.push(next);
  }}
  assert(reached.size/floors.size>.98,`disconnected physical region ${seed}: ${reached.size}/${floors.size}`);
 }
 for(let z=0;z<128;z+=2)for(let x=0;x<128;x+=2){const s=sampleRegion(rx*128+x,rz*128+z,seed);assert(s.ceiling>5);assert(!(s.gap&&s.occupied));if(s.gap)gaps++;}
}
assert(halls/(halls+mazes)>.4&&halls/(halls+mazes)<.6);assert(gaps>100);
assert.equal(Object.keys(ZONE_AMBIENCE).length,12);
assert.equal(new Set(Object.values(ZONE_AMBIENCE).map(v=>JSON.stringify(v))).size,12);
for(const p of Object.values(ZONE_AMBIENCE)){assert(p.bands.every(f=>f>=60&&f<=3000));assert(p.levels.every(g=>g>=0&&g<=.04));}
// Sleeping books stop rotating on a real collider and wake after support removal.
const world=Object.create(WorldGenerator.prototype),scene=new THREE.Scene(),mesh=new THREE.Mesh();mesh.position.set(0,.041,0);scene.add(mesh);
const col={minX:-2,maxX:2,minY:-1,maxY:0,minZ:-2,maxZ:2,surface:'wood',climbable:true};
Object.assign(world,{scene,projectiles:[{mesh,velocity:new THREE.Vector3(),age:0,returning:false}],returnThrows:[],bookThrowCooldown:0,fragile:[],spatialGrid:new Map(),spatialCellSize:4,sound:{playBookImpact(){}}});
world.insertColliderIntoGrid(col);
for(let i=0;i<120;i++)world.updateLooseObjects(1/60,new THREE.Vector3(),new THREE.Vector3(1,0,0));
assert(world.projectiles[0].sleeping);const rotation=mesh.rotation.clone();
for(let i=0;i<120;i++)world.updateLooseObjects(1/60,new THREE.Vector3(),new THREE.Vector3(1,0,0));
assert.equal(mesh.rotation.x,rotation.x);assert.equal(mesh.rotation.z,rotation.z);
world.removeColliderFromGrid(col);world.updateLooseObjects(1/60,new THREE.Vector3(),new THREE.Vector3(1,0,0));assert(!world.projectiles[0].sleeping);assert(mesh.position.y<.04);
console.log('PASS v006: connected 64-bay region graphs, no degree-one branches, shared region edges, mix',halls,mazes,'parkour gaps',gaps,'12 ambient profiles, settled-book sleep');
// Apply authoritative snapshots to another world, including live collision changes.
const guest=Object.create(WorldGenerator.prototype),guestScene=new THREE.Scene(),material=new THREE.MeshStandardMaterial();
Object.assign(world,{nearChunks:new Map(),fragile:[]});
Object.assign(guest,{disturbances:[],scene:guestScene,projectiles:[],fragile:[],nearChunks:new Map(),brokenLedges:new Set(),centerBoxGeo:new THREE.BoxGeometry(1,1,1),bookPropMat:material,spatialGrid:new Map(),spatialCellSize:4});
const ledgeCol={minX:3,maxX:4,minY:0,maxY:.1,minZ:3,maxZ:4,surface:'wood',climbable:true};
const ledgeMesh=new THREE.Mesh();guestScene.add(ledgeMesh);guest.insertColliderIntoGrid(ledgeCol);
world.fragile=[{col:{...ledgeCol},mesh:new THREE.Mesh(),fallen:true,timer:0}];
guest.fragile=[{col:ledgeCol,mesh:ledgeMesh,fallen:false,timer:-1}];
function mutable(stateB){return {mesh:new THREE.Mesh(),crownMesh:new THREE.Mesh(),collider:{minX:9.5,maxX:10.5,minY:0,maxY:2.14,minZ:9.5,maxZ:10.5},posA:new THREE.Vector3(10,0,10),posB:new THREE.Vector3(12,0,10),rotYA:0,rotYB:.06,sx:1,sy:2,sz:1,stateB};}
const hostMutable=mutable(true),guestMutable=mutable(false);
world.nearChunks.set('test',{mutables:[hostMutable]});guest.nearChunks.set('test',{mutables:[guestMutable]});guest.insertColliderIntoGrid(guestMutable.collider);
guest.applyLooseState(world.captureLooseState());
assert.equal(guest.projectiles.length,world.projectiles.length);
assert.deepEqual(guest.projectiles[0].mesh.position.toArray(),world.projectiles[0].mesh.position.toArray());
assert.equal(ledgeMesh.visible,false);assert(guest.brokenLedges.has('3,3'));
const found=[];guest.queryCollidersNear(3,4,3,4,found);assert(!found.includes(ledgeCol));
assert.equal(guestMutable.mesh.position.x,12);assert.equal(guestMutable.collider.minX,11.5);
console.log('PASS authoritative snapshots: books, collapsed ledge collider removal/journal, mutable wall mesh and collider');
