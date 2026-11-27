const assert=require('node:assert/strict'),vm=require('node:vm'),{buildSync}=require('esbuild');
const mod={exports:{}};
vm.runInNewContext(buildSync({stdin:{contents:"export * from './src/world/RareVisitor';export * from './src/world/WaxMaze';export * from './src/world/CornerPresence';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text,{module:mod,exports:mod.exports,require,console});
const {DarkWait,createWaxMaze,findCornerShadow}=mod.exports;
const wait=new DarkWait(()=>0);
for(let i=0;i<59;i++)assert.equal(wait.update(1,true,true),false);
assert.equal(wait.update(1,true,true),true);
for(let i=0;i<179;i++)assert.equal(wait.update(1,true,true),false);
wait.protect();for(let i=0;i<1199;i++)assert.equal(wait.update(1,true,true),false);
const reset=new DarkWait(()=>0);reset.update(59,true,true);reset.update(.1,false,true);assert.equal(reset.idle,0);reset.update(59,true,true);reset.update(.1,true,false);assert.equal(reset.idle,0);
const rare=new DarkWait(()=>.99);for(let i=0;i<125;i++)assert.equal(rare.update(1,true,true),false);
for(const seed of [1,91,12481,50441]){
 const m=createWaxMaze(seed),adj=Array.from({length:m.size*m.size},()=>[]);
 for(const [a,b]of m.edges){adj[a].push(b);adj[b].push(a);}
 const seen=new Set([0]),queue=[0];while(queue.length)for(const n of adj[queue.pop()])if(!seen.has(n)){seen.add(n);queue.push(n);}
 assert.equal(seen.size,121);assert(m.edges.length>=120);assert(m.blocks.filter(b=>!b.wall).length>350);
 for(const b of m.blocks){assert([b.x,b.y,b.z,b.w,b.h,b.d].every(Number.isFinite));assert(b.w>0&&b.h>0&&b.d>0);if(!b.wall)assert(b.y+b.h/2>96&&b.y+b.h/2<104);}
}
const eye={x:0,y:1.6,z:0},fwd={x:0,y:0,z:-1},right={x:1,y:0,z:0};
assert.equal(findCornerShadow(eye,fwd,right,[]),null);
const walls=[{minX:10,maxX:14,minY:-8,maxY:12,minZ:-17,maxZ:-13}];
assert(findCornerShadow(eye,fwd,right,walls,()=>0),'peek requires real occluding corner');
console.log('PASS: dark stationary wait/reset/chance/cooldown; multi-seed maze connectivity/support; corner visibility placement');
