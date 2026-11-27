const assert=require('node:assert/strict'),vm=require('node:vm'),{buildSync}=require('esbuild'),m={exports:{}};
vm.runInNewContext(buildSync({stdin:{contents:"export * from './src/world/SpatialArchitecture';export * from './src/world/SpatialTheme';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text,{module:m,exports:m.exports,require,console});
const {createSpace,SPACE_ZONES}=m.exports;
for(const zone of ['entrance_amber',...SPACE_ZONES]){
 const l=createSpace(0,0,12481,zone),ceilings=[];let rays=0,closed=0;
 for(const n of l.nodes){
  const roof=l.volumes.filter(v=>v.solid&&v.role==='roof'&&Math.abs(v.x-n.x)<=v.w/2+1e-5&&Math.abs(v.z-n.z)<=v.d/2+1e-5&&v.y-v.h/2>n.y+.9).sort((a,b)=>(a.y-a.h/2)-(b.y-b.h/2))[0];
  assert(roof,zone+': every route must have an actual ceiling');ceilings.push(roof.y-roof.h/2-n.y);
  if(Math.abs(n.x)>39||Math.abs(n.z)>39)continue;
  for(let i=0;i<8;i++){rays++;const dx=Math.cos(i*Math.PI/4),dz=Math.sin(i*Math.PI/4);let hit=false;
   for(let d=1;d<=56;d+=1){const x=n.x+dx*d,z=n.z+dz*d;if(l.volumes.some(v=>v.solid&&v.role==='mass'&&Math.abs(v.x-x)<v.w/2&&Math.abs(v.z-z)<v.d/2&&n.y+1.5>v.y-v.h/2&&n.y+1.5<v.y+v.h/2)){hit=true;break;}}
   if(hit)closed++;
  }
 }
 assert(closed/rays>.55,zone+': indoor sightline containment '+closed/rays);
 assert(Math.max(...ceilings)<42,zone+': no outdoor-scale 70m roof');
 if(zone==='fluorescent_void')assert(l.volumes.filter(v=>v.material==='light').length>=15,'readable local fixtures');
 console.log('INTERIOR',zone,'ceiling median',ceilings.sort((a,b)=>a-b)[Math.floor(ceilings.length/2)].toFixed(1),'sightlines',Math.round(closed/rays*100)+'%');
}
console.log('PASS: all families have physical ceilings and enclosing book/material masses; fluorescent fixture density');
