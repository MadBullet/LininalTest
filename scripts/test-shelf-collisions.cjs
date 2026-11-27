const assert=require('node:assert/strict'),vm=require('node:vm'),{buildSync}=require('esbuild'),m={exports:{}};
vm.runInNewContext(buildSync({stdin:{contents:"export {WorldGenerator} from './src/world/WorldGenerator';export {getSpace} from './src/world/SpatialArchitecture';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text,{module:m,exports:m.exports,require,console});
const {WorldGenerator,getSpace}=m.exports;
let checks=0;const zones=new Set();
for(const seed of [91,12481,50441]){
 const w=Object.create(WorldGenerator.prototype);Object.assign(w,{seed,proceduralCollision:true,volumeColliderCache:new WeakMap(),spatialGrid:new Map(),spatialCellSize:4,personalColliders:null});
 const seen=new Set();
 for(let z=-2;z<=2;z++)for(let x=-2;x<=2;x++){
  const layout=getSpace(x,z,seed);if(seen.has(layout.zone))continue;seen.add(layout.zone);zones.add(layout.zone);
  for(const v of layout.volumes){if(v.role==='fragile'||!v.solid)continue;
   for(const offset of [0,-96]){
    const out=[];w.queryCollidersNear(v.x-.01,v.x+.01,v.z-.01,v.z+.01,out);
    assert(out.some(c=>Math.abs(c.minX-(v.x-v.w/2))<1e-6&&Math.abs(c.maxX-(v.x+v.w/2))<1e-6&&Math.abs(c.minZ-(v.z-v.d/2))<1e-6&&Math.abs(c.maxZ-(v.z+v.d/2))<1e-6&&Math.abs(c.minY-(v.y-v.h/2+offset))<1e-6&&Math.abs(c.maxY-(v.y+v.h/2+offset))<1e-6),`${layout.zone}: missing collider at ${v.x},${v.y+offset},${v.z}`);
    checks++;
   }
  }
 }
}
assert.equal(zones.size,12);console.log('PASS:',checks,'solid volume/collider matches across 12 families and 3 seeds, original AND periodic copy; empty streamed collision grid');
