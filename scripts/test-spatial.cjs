const assert=require('node:assert/strict'),vm=require('node:vm');
const {buildSync}=require('esbuild'),mod={exports:{}};
vm.runInNewContext(buildSync({stdin:{contents:"export * from './src/world/SpatialArchitecture';export * from './src/world/TraversalValidation';export * from './src/world/SpatialTheme';export * from './src/world/CornerPresence';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text,{module:mod,exports:mod.exports,require,console});
const {createSpace,validateSpace,SPACE_ZONES,spaceTheme}=mod.exports;
let total=0;const failures=[];
for(const seed of [91,12481,50441])for(const [x,z]of [[0,0],[1,-1],[-3,2]])for(const zone of ['entrance_amber',...SPACE_ZONES]){
 const layout=createSpace(x,z,seed,zone),issues=validateSpace(layout);
 if(issues.length)failures.push({seed,x,z,zone,issues:issues.slice(0,3)});
 assert(layout.links.some(e=>e.action!=='walk'),'integral parkour routes '+zone);
 const walk=layout.nodes.map(()=>[]);for(const e of layout.links)if(e.action==='walk'){walk[e.a].push(e.b);walk[e.b].push(e.a);}
 const reached=new Set([layout.ports[0]]),todo=[layout.ports[0]];while(todo.length)for(const n of walk[todo.pop()])if(!reached.has(n)){reached.add(n);todo.push(n);}
 assert(layout.ports.some(p=>!reached.has(p)),'parkour must not be only an optional side route '+zone);
 total++;
}
for(const seed of [91,12481,50441])for(let z=-3;z<=3;z++)for(let x=-3;x<=3;x++){
 const layout=createSpace(x,z,seed);
 for(const [dx,dz]of [[1,0],[0,1]]){
  assert.notEqual(spaceTheme(x,z,seed),spaceTheme(x+dx,z+dz,seed),'neighbor contrast');
  const other=createSpace(x+dx,z+dz,seed);
  const a=layout.nodes.filter(n=>layout.ports.includes(n.id)),b=other.nodes.filter(n=>other.ports.includes(n.id));
  assert(a.some(p=>b.some(q=>Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z)<.001)),'matching physical seam');
 }
}
console.log(JSON.stringify(failures,null,2));assert.equal(failures.length,0);
console.log('PASS:',total,'multi-seed, multi-coordinate layouts; swept-body paths, support, headroom, return graph, nonoptional parkour, seam ports and adjacent-family contrast');
