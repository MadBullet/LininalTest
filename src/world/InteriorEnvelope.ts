import type { SpaceLayout,SpaceMaterial,SpaceVolume } from './SpatialArchitecture';
import type { ZoneId } from './ZoneSystem';
interface Void {ax:number;bx:number;az:number;bz:number;ceiling:number;}
interface Interior {width:number;height:number;material:SpaceMaterial;rooms:number[][];}
// Dimensions describe inhabited negative space, not a scattering of objects.
const INTERIORS:Record<ZoneId,Interior>={
 entrance_amber:{width:7,height:15,material:'book',rooms:[[0,-4,24,25,12],[0,-30,23,26,13]]},
 enclosed_portals:{width:4.6,height:3.7,material:'book',rooms:[[-30,-26,15,13,4.2],[16,-30,18,14,5],[32,8,13,15,4.3],[10,32,16,12,3.9],[-30,22,14,14,4.5]]},
 lattice_canopy:{width:6.4,height:7,material:'book',rooms:[[-17,-20,24,19,10],[22,16,19,25,12]]},
 vertigo_canyon:{width:5.6,height:13,material:'book',rooms:[[-15,-2,15,62,22],[16,10,13,44,18]]},
 fluorescent_void:{width:5.4,height:3.8,material:'book',rooms:[[-22,-30,30,8,4],[-10,-16,8,30,4.5],[10,-8,43,8,4.2],[30,15,8,34,4]]},
 pale_birch_vault:{width:6,height:4.6,material:'pale',rooms:[[-25,-28,26,18,6.5],[20,-26,28,16,5.2],[25,22,20,29,7],[-20,24,32,22,5.5]]},
 cathedral_atrium:{width:5.8,height:7,material:'book',rooms:[[-22,-20,25,27,12],[23,-18,24,26,14],[22,23,26,24,13],[-21,22,25,25,11]]},
 tilted_subsidence:{width:4.8,height:4.4,material:'book',rooms:[[-12,-28,24,15,6],[25,14,18,24,5.5],[-24,24,20,14,4.8]]},
 catalog_well:{width:4.8,height:5.2,material:'catalog',rooms:[[-19,-19,22,22,10],[20,-17,22,24,12],[19,20,24,23,11],[-19,20,21,22,10]]},
 monolith_collapse:{width:5.8,height:6.3,material:'book',rooms:[[-18,0,29,32,13],[17,6,24,39,16]]},
 paper_bindery:{width:5.6,height:5.6,material:'paper',rooms:[[-22,-18,24,30,8.5],[12,10,28,27,11]]},
 reading_amphitheater:{width:5.8,height:6.5,material:'book',rooms:[[0,-26,36,21,10],[27,0,21,35,11],[0,27,35,21,9],[-27,0,21,35,10]]},
};
/** Exact rectangular subtraction by a sweep of room/route boundaries. Bands
 * are merged into long masses; there is no visible voxel or universal floor.
 * Routes are voids IN a continuous library, not stairs in an outdoor scene.
 */
export function encloseSpace(layout:SpaceLayout):void {
 const spec=INTERIORS[layout.zone],ox=layout.mx*112,oz=layout.mz*112,voids:Void[]=[];
 const add=(ax:number,bx:number,az:number,bz:number,ceiling:number)=>voids.push({ax:Math.max(-56,ax),bx:Math.min(56,bx),az:Math.max(-56,az),bz:Math.min(56,bz),ceiling});
 for(const e of layout.links){const a=layout.nodes[e.a],b=layout.nodes[e.b];
  // Traversal galleries must read as rooms, not identical narrow maze tubes.
  // Expand negative space only: no floor/bridge can fill the actual jump gap.
  const traversal=e.action!=='walk';
  const pad=traversal?Math.max(spec.width/2,layout.zone==='enclosed_portals'?3.4:5.8):spec.width/2;
  add(Math.min(a.x,b.x)-ox-pad,Math.max(a.x,b.x)-ox+pad,Math.min(a.z,b.z)-oz-pad,Math.max(a.z,b.z)-oz+pad,Math.max(a.y,b.y)+(traversal?Math.max(spec.height,8.5):spec.height));
 }
 // Rooms follow the variant orientation/proportions through nearby route levels.
 for(const [x,z,w,d,h]of spec.rooms){
  const nodes=layout.nodes.filter(n=>Math.abs(n.x-ox-x)<w/2+3&&Math.abs(n.z-oz-z)<d/2+3);
  add(x-w/2,x+w/2,z-d/2,z+d/2,Math.max(-8,...nodes.map(n=>n.y))+h);
 }
 // Explicit consistent, doorless exits leave generous standing clearance.
 for(const id of layout.ports){const n=layout.nodes[id];add(n.x-ox-4,n.x-ox+4,n.z-oz-4,n.z-oz+4,Math.max(n.y+4.5,-2));}
 const xs=[...new Set([-56,56,...voids.flatMap(v=>[v.ax,v.bx])])].sort((a,b)=>a-b);
 const zs=[...new Set([-56,56,...voids.flatMap(v=>[v.az,v.bz])])].sort((a,b)=>a-b);
 const maxTop=Math.max(60,...voids.map(v=>v.ceiling))+3,volumes:SpaceVolume[]=[];
 const pending=new Map<string,SpaceVolume>();
 for(let zi=0;zi<zs.length-1;zi++){
  const az=zs[zi],bz=zs[zi+1],z=(az+bz)/2;let start=xs[0],last=-Infinity;
  const emit=(ax:number,bx:number,top:number)=>{
   if(bx-ax<.001||bz-az<.001)return;
   const solidWall=top===-Infinity,bottom=solidWall?-88:top,height=solidWall?maxTop+88:2.6;
   const key=`${ax},${bx},${bottom},${height}`;
   const previous=pending.get(key);
   if(previous&&Math.abs(previous.z+previous.d/2-(oz+az))<.001){previous.z+= (bz-az)/2;previous.d+=bz-az;return;}
   const v:SpaceVolume={x:ox+(ax+bx)/2,y:bottom+height/2,z:oz+z,w:bx-ax,h:height,d:bz-az,material:spec.material,solid:true,role:solidWall?'mass':'roof'};
   pending.set(key,v);volumes.push(v);
  };
  for(let xi=0;xi<xs.length-1;xi++){
   const x=(xs[xi]+xs[xi+1])/2,cover=voids.filter(v=>x>v.ax-.001&&x<v.bx+.001&&z>v.az-.001&&z<v.bz+.001);
   const top=cover.length?Math.max(...cover.map(v=>v.ceiling)):-Infinity;
   if(xi===0){last=top;start=xs[xi];}else if(top!==last){emit(start,xs[xi],last);start=xs[xi];last=top;}
  }
  emit(start,56,last);
 }
 // All ceilings now belong to the envelope. Small low crawl beams remain
 // deliberate obstacles; outdoor freestanding roof plates are removed.
 layout.volumes=layout.volumes.filter(v=>v.role!=='roof'||(v.h<.5&&Math.min(v.w,v.d)<1.2));
 layout.volumes.push(...volumes);
 // Book-and-timber coffers make an inhabited ceiling, not a featureless sky
 // plate. Each room spans into its enclosing wall mass at both ends.
 for(const [x,z,w,d,h]of spec.rooms){
  if(h<7)continue;
  const near=layout.nodes.filter(n=>Math.abs(n.x-ox-x)<w/2+3&&Math.abs(n.z-oz-z)<d/2+3);
  const bottom=Math.max(-8,...near.map(n=>n.y))+h;
  const pitch=layout.zone==='lattice_canopy'?5:9;
  for(let v=-w/2+3;v<w/2;v+=pitch)layout.volumes.push({x:ox+x+v,y:bottom-.35,z:oz+z,w:.32,h:.7,d:d+.8,material:'wood',solid:true,role:'roof'});
 }
 if(layout.zone==='fluorescent_void')for(let i=4;i<layout.nodes.length;i+=5){const n=layout.nodes[i];layout.volumes.push({x:n.x,y:n.y+2.85,z:n.z,w:1.4,h:.07,d:.12,material:'light',solid:false,role:'furniture'});}

}
