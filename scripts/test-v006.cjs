const assert=require('node:assert/strict');
const {buildSync}=require('esbuild');
const vm=require('node:vm');
// Preserve movement, input, cleanup, flashlight and real geometry regressions.
const {WorldGenerator,THREE}=require('./test-v004.cjs');
// Superseded 50/50 hall/maze masks are intentionally not acceptance tests.
// Retain physical-object/network regressions below, and test the replacement
// geometry and audio through the same modules used by the live game.
require('./test-spatial.cjs');
require('./test-interiors.cjs');
require('./test-recursive-loop.cjs');
require('./test-shelf-collisions.cjs');
require('./test-zone-ambience.cjs');
require('./test-rare-visitor.cjs');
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
console.log('PASS: settled-book sleep and wake after support removal');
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
