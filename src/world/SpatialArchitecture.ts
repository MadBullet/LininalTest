import {createLibraryStudy,libraryStudyEnabled} from './LibraryStudy';
import { encloseSpace } from './InteriorEnvelope';
import { hash2i } from '../math/SeededRandom';
import type { ZoneId } from './ZoneSystem';
import { SPACE_SIZE,spaceCoordinates,spaceTheme } from './SpatialTheme';
export type SpaceMaterial='book'|'stone'|'wood'|'paper'|'iron'|'catalog'|'pale'|'light'|'sheet';
export interface SpaceVolume {x:number;y:number;z:number;w:number;h:number;d:number;material:SpaceMaterial;solid:boolean;role:'mass'|'floor'|'roof'|'furniture'|'curtain'|'fragile';}
export interface SpaceNode {x:number;y:number;z:number;w:number;id:number;sizeX?:number;sizeZ?:number;}
export interface SpaceLink {a:number;b:number;action:'walk'|'jump'|'mantle';gap:number;rise:number;}
export interface SpaceLayout {mx:number;mz:number;zone:ZoneId;variant:number;volumes:SpaceVolume[];nodes:SpaceNode[];links:SpaceLink[];ports:number[];}
const cache=new Map<string,SpaceLayout>();
const BASE=-8;
/** Traversal limits deliberately below 6.55m/s jump / 19.6m/s² gravity and 6.2m/s sprint. */
export const TRAVERSAL={gap:1.65,rise:1.15,width:2.8,headroom:2.2};
export function createSpace(mx:number,mz:number,seed:number,forcedZone?:ZoneId):SpaceLayout {
 const zone=forcedZone??spaceTheme(mx,mz,seed),variant=Math.floor(hash2i(mx,mz,seed+37003)*3);
 const result:SpaceLayout={mx,mz,zone,variant,volumes:[],nodes:[],links:[],ports:[]};
 const ox=mx*SPACE_SIZE,oz=mz*SPACE_SIZE;
 const box=(x:number,top:number,z:number,w:number,h:number,d:number,material:SpaceMaterial='book',role:SpaceVolume['role']='mass',solid=true)=>{
  result.volumes.push({x:ox+x,y:BASE+top-h/2,z:oz+z,w,h,d,material,role,solid});
 };
 const floor=(x:number,y:number,z:number,w:number,d:number,mat:SpaceMaterial='book')=>{
  // Actual full-depth archive masses, not unsupported bridge meshes.
  box(x,y-.25,z,w,72,d,mat==='stone'?'book':mat,'mass');box(x,y,z,w,.25,d,mat,'floor');
 };
 const node=(x:number,y:number,z:number,w=3.6,mat:SpaceMaterial='book',sizeX=w,sizeZ=w)=>{
  const id=result.nodes.length;result.nodes.push({id,x:ox+x,y:BASE+y,z:oz+z,w,sizeX,sizeZ});floor(x,y,z,sizeX,sizeZ,mat);return id;
 };
 const connect=(a:number,b:number,challenge=false,mat:SpaceMaterial='book'):void=>{
  const A=result.nodes[a],B=result.nodes[b],dx=B.x-A.x,dz=B.z-A.z,distance=Math.hypot(dx,dz);
  if(distance<.01)return;
  if(zone==='enclosed_portals'&&Math.abs(dx)>.1&&Math.abs(dz)>.1){
   if(Math.abs(dx)>=Math.abs(dz)&&Math.abs(dx)>20){const x=(A.x+B.x)/2-ox,m1=node(x,A.y-BASE,A.z-oz,3.6,mat),m2=node(x,B.y-BASE,B.z-oz,3.6,mat);connect(a,m1,challenge,mat);connect(m1,m2,challenge,mat);connect(m2,b,challenge,mat);}
   else if(Math.abs(dz)>20){const z=(A.z+B.z)/2-oz,m1=node(A.x-ox,A.y-BASE,z,3.6,mat),m2=node(B.x-ox,B.y-BASE,z,3.6,mat);connect(a,m1,challenge,mat);connect(m1,m2,challenge,mat);connect(m2,b,challenge,mat);}
   else {const mid=node(A.x-ox,(A.y+B.y)/2-BASE,B.z-oz,3.6,mat);connect(a,mid,challenge,mat);connect(mid,b,challenge,mat);}return;
  }
  challenge=challenge&&Math.abs(B.y-A.y)<.28;
  const ux=dx/distance,uz=dz/distance;
  const width=challenge?3.2:3.6;
  // Projected footprint along travel; gaps are measured between surfaces, not centres.
  const support=width*(Math.abs(ux)+Math.abs(uz));
  const count=Math.max(1,Math.ceil(distance/(support+(challenge?(zone==='monolith_collapse'?1.4:1.05):.4))),Math.ceil(Math.abs(B.y-A.y)/TRAVERSAL.rise));
  let previous=a;
  const stair=Math.abs(B.y-A.y)>.28,step=distance/count;
  for(let i=1;i<=count;i++){
   const t=i/count;
   const next=i===count?b:node(A.x-ox+dx*t,A.y-BASE+(B.y-A.y)*t,A.z-oz+dz*t,width,mat,stair&&Math.abs(ux)>=Math.abs(uz)?Math.max(.7,step*Math.abs(ux)+.04):width,stair&&Math.abs(uz)>Math.abs(ux)?Math.max(.7,step*Math.abs(uz)+.04):width);
   const P=result.nodes[previous],Q=result.nodes[next],length=Math.hypot(Q.x-P.x,Q.z-P.z);
   const projected=((P.sizeX??P.w)+(Q.sizeX??Q.w))/2*Math.abs(ux)+((P.sizeZ??P.w)+(Q.sizeZ??Q.w))/2*Math.abs(uz);
   const gap=Math.max(0,length-projected),rise=Math.abs(Q.y-P.y);
   result.links.push({a:previous,b:next,gap,rise,action:gap>.15?'jump':rise>.27?'mantle':'walk'});
   previous=next;
  }
 };
 const cycle=(points:Array<[number,number,number]>,challenge=true,mat:SpaceMaterial='book',width=4)=>{
  const ids=points.map(p=>node(p[0],p[1],p[2],width,mat));
  ids.forEach((id,i)=>connect(id,ids[(i+1)%ids.length],challenge,mat));return ids;
 };
 const ports=[node(0,0,-56,4),node(56,0,0,4),node(0,0,56,4),node(-56,0,0,4)];result.ports=ports;
 const attach=(ids:number[],challenge=true,mat:SpaceMaterial='book')=>{
  for(const port of ports){if(zone==='entrance_amber'&&port===ports[0])continue;const P=result.nodes[port];const target=[...ids].sort((a,b)=>Math.hypot(result.nodes[a].x-P.x,result.nodes[a].z-P.z)-Math.hypot(result.nodes[b].x-P.x,result.nodes[b].z-P.z))[0];const T=result.nodes[target];const gate=node((P.x-ox)*40/56,T.y-BASE,(P.z-oz)*40/56,4,mat);connect(port,gate,challenge,mat);connect(gate,target,challenge,mat);}
 };
 const desk=(x:number,y:number,z:number)=>{
  box(x,y+.78,z,1.7,.12,.7,'wood','furniture');for(const side of [-1,1])box(x+side*.65,y+.72,z,.1,.72,.5,'wood','furniture');
 };
 const shelfRoom=(x:number,y:number,z:number,w:number,d:number,height:number,openX=true)=>{
  floor(x,y,z,w,d,'stone');
  // Walls leave wide, explicit doorway-free openings on all four sides.
  for(const side of [-1,1]){
   box(x+side*w/2,y+height,z-d*.33,1,height,d*.33);box(x+side*w/2,y+height,z+d*.33,1,height,d*.33);
   box(x-w*.33,y+height,z+side*d/2,w*.33,height,1);box(x+w*.33,y+height,z+side*d/2,w*.33,height,1);
  }
  box(x,y+height+.5,z,w+1,.5,d+1,'book','roof');
 };
 switch(zone){
  case 'entrance_amber':{
   // Preserve one-metre shelf intervals and a descending central bowl, not a flat avenue.
   for(let row=0;row<22;row++)for(let col=-8;col<=8;col++){
    const x=col*1.9,z=-4.05-row*1.9;
    const y=Math.abs(col)<=4?-.26-Math.min(row,15)*.45-(4-Math.abs(col))*.19*Math.min(1,row/7):Math.max(-7.7,5.2+(Math.abs(col)-5)*1.55-row*.54);
    box(x,8+y,z,.9,90,.9,'book');
   }
   let previous=result.nodes.length;result.nodes.push({id:previous,x:ox,y:0,z:oz-2.6,w:1.2});
   for(let row=0;row<22;row++) {
    const y=-.26-Math.min(row,15)*.45-.76*Math.min(1,row/7),id=result.nodes.length;
    result.nodes.push({id,x:ox,y,z:oz-4.05-row*1.9,w:.9});
    result.links.push({a:previous,b:id,action:'jump',gap:row===0?.4:1,rise:Math.abs(result.nodes[previous].y-y)});previous=id;
   }
   const hub=node(0,.2,-46,6,'stone');
   connect(previous,hub,false,'book');connect(ports[0],hub,false,'stone');
   // Side exits descend around, not through, the marble spawn platform.
   const ring=cycle([[-30,0,-50],[30,0,-50],[34,0,30],[-34,0,30]],true,'stone');attach(ring);connect(hub,ring[0]);connect(hub,ring[1]);
   break;
  }
  case 'enclosed_portals':{
   const positions:Array<[number,number,number]>=[[-30,0,-26],[16,1,-30],[32,2,8],[10,1,32],[-30,0,22]];
   const ids=cycle(positions,true,'stone',5);attach(ids);
   positions.forEach(([x,y,z],i)=>{shelfRoom(x,y,z,12+(i%2)*5,10+(i%3)*3,3.6+(i%3)*1.3);desk(x+3,y,z+2);});
   // Short nested passages have a low volume, not a copy of the open-zone roof.
   for(let i=0;i<positions.length;i++){const [x,y,z]=positions[i];box(x,y+3.1,z,5,.4,7,'wood','roof');}
   break;
  }
  case 'lattice_canopy':{
   const ids=cycle([[-32,0,-30],[15,2,-36],[36,4,-8],[24,6,30],[-20,4,36],[-38,2,4]],true,'book');attach(ids);
   for(const [x,z]of [[-46,-46],[46,-46],[46,46],[-46,46]])box(x,31,z,3,105,3);
   for(let tier=0;tier<3;tier++)for(const offset of [-46,0,46]){
    box(offset,24+tier*4,0,.65,.8,96,'wood','roof');box(0,26+tier*4,offset,96,.8,.65,'wood','roof');
   }
   break;
  }
  case 'vertigo_canyon':{
   const points:Array<[number,number,number]>=[[-8,0,-43],[-20,1,-23],[-12,3,-3],[-24,5,20],[-8,3,42],[17,1,34],[9,0,8],[24,2,-12],[13,1,-38]];
   const ids=cycle(points,true,'stone');attach(ids);
   for(let i=0;i<8;i++){if(i===3||i===4)continue;const z=-43+i*12,wave=Math.sin(i*.85)*7;box(-34+wave,48,z,10,120,14);box(36+wave,62,z,10,134,14);}
   // No roof: a tall, winding slit with side ledges and different-height opposing walls.
   break;
  }
  case 'fluorescent_void':{
   const points:Array<[number,number,number]>=[[-34,0,-30],[-10,0,-30],[-10,1,-8],[30,1,-8],[30,0,30],[3,0,30],[3,1,12],[-34,1,12]];
   const ids=cycle(points,true,'iron',3.6);attach(ids,true,'iron');
   points.forEach(([x,y,z],i)=>{box(x,y+3.3,z,8,.7,10,'iron','roof');const next=points[(i+1)%points.length];if(Math.abs(next[0]-x)>Math.abs(next[2]-z))box(x+Math.sign(next[0]-x)*11,y+3,z+4,8,75,1);else box(x+4,y+3,z+Math.sign(next[2]-z)*11,1,75,8);if(i%2===0)box(x,y+2.7,z,.7,.06,.12,'light','furniture',false);});
   for(const [x,z]of [[-22,-22],[10,-17],[40,12],[-15,22]])box(x,4,z,2,76,4,'book');
   break;
  }
  case 'pale_birch_vault':{
   const pads:Array<[number,number,number,number,number]>=[[-25,0,-28,24,16],[20,1,-26,26,14],[25,2,22,18,27],[-20,3,24,30,20],[0,4,0,12,12]];
   pads.forEach(([x,y,z,w,d])=>floor(x,y,z,w,d,'pale'));
   const ids=cycle(pads.map(p=>[p[0],p[1],p[2]]),true,'pale');attach(ids,true,'pale');
   for(const [x,z]of [[-38,-30],[-38,20],[38,20],[38,-30]]){box(x,16,z,3,88,3,'pale');box(x/2,18,z,38,.7,4,'pale','roof');}
   break;
  }
  case 'cathedral_atrium':{
   const points:Array<[number,number,number]>=[];
   for(let i=0;i<16;i++){const a=i*Math.PI/8;points.push([Math.sin(a)*35,Math.sin(i/16*Math.PI)*7,Math.cos(a)*35]);}
   const ids=cycle(points,true,'stone',4.8);attach(ids,true,'stone');
   for(let i=0;i<12;i++){const a=(i+.5)*Math.PI/6;box(Math.sin(a)*45,68,Math.cos(a)*45,4,140,4);}
   // One monumental, stepped canopy supported by the outer pier bundles.
   for(const level of [0,1,2])box(0,69+level*4,0,96-level*17,1,96-level*17,'book','roof');
   break;
  }
  case 'tilted_subsidence':{
   const points:Array<[number,number,number]>=[[-35,0,-31],[-8,3,-34],[28,6,-20],[34,4,15],[12,1,34],[-25,3,25],[-35,1,0]];
   const ids=cycle(points,true,'wood');attach(ids);
   // Stepped sheared masses: their walkable geometry, not a decorative tilted shell, defines ascent.
   for(let i=0;i<7;i++){const x=-21+i*6;box(x,2+i*.75,0,6.1,78,17);box(x,7+i*.75,0,6.1,1.1,17,'wood','roof');}
   const low1=node(-42,0,-31),low2=node(-42,0,-18);connect(ids[0],low1,false);connect(low1,low2,false);connect(low2,ids[6],false);box(-42,1.53,-24,5,.45,1,'book','roof');
   break;
  }
  case 'catalog_well':{
   const points:Array<[number,number,number]>=[[-29,0,-29],[10,2,-29],[29,4,-10],[29,6,26],[-6,8,29],[-29,6,10],[-29,3,-10]];
   const ids=cycle(points,true,'catalog');attach(ids,true,'catalog');
   for(const side of [-1,1]){
    for(const half of [-1,1]){box(side*39,27,half*23,10,99,28,'catalog');box(half*23,27,side*39,28,99,10,'catalog');}
    for(let step=0;step<8;step++)box(side*33,.6+step*1.05,-21+step*5,2.2,.3,2,'catalog','furniture');
   }
   box(0,31,0,88,1,88,'catalog','roof');
   break;
  }
  case 'monolith_collapse':{
   const points:Array<[number,number,number]>=[[-36,0,-35],[0,2,-37],[36,4,-29],[37,7,9],[22,5,36],[-16,2,36],[-37,1,10]];
   const ids=cycle(points,true,'book');attach(ids);
   // Three interlocking supported masses, each with a different footprint and top profile.
   for(const [x,z,h,tilt]of [[-15,0,34,.32],[16,-10,28,-.28]]){
    floor(x,0,z,9,12,'book');
    for(let y=0;y<h;y+=.25)box(x+Math.tan(tilt)*(y+.125),y+.25,z,7/Math.cos(tilt),.25,10,'book');
   }
   box(-12,4,21,24,78,9);box(-13,9,20,18,5,8);
   break;
  }
  case 'paper_bindery':{
   const points:Array<[number,number,number]>=[[-31,0,-32],[2,1,-30],[32,2,-12],[25,3,29],[-10,2,33],[-34,1,9]];
   const ids=cycle(points,true,'paper',5);attach(ids,true,'paper');
   for(const [x,z,w,d,h]of [[-19,-9,13,18,6],[8,7,16,15,9],[26,-29,11,14,5],[-10,15,12,9,7]]){
    box(x,h,z,w,80,d,'paper');for(let y=0;y<h;y+=.6)box(x,y,z,w+.05,.035,d+.05,'pale','furniture');
   }
   for(const [x,z]of [[-25,-10],[15,10]]){box(x,1,z,2,1,3,'iron','furniture');box(x,4,z,3,.4,3,'iron','furniture');for(const side of [-1,1])box(x+side*1.2,4,z,.2,3,.2,'iron','furniture');}
   for(let i=0;i<9;i++)box(-20+i*5,11,-2,2.6,7,.035,'sheet','curtain',false);
   box(0,11,-2,48,.3,.5,'wood','roof');box(-24,11,-2,1,83,1);box(24,11,-2,1,83,1);
   break;
  }
  case 'reading_amphitheater':{
   const rings:number[][]=[];
   for(let tier=0;tier<4;tier++){
    const radius=17+tier*7,ids:number[]=[];
    for(let i=0;i<32;i++){
     const a=i*Math.PI/16,x=Math.sin(a)*radius,z=Math.cos(a)*radius,y=tier*1.05;
     // Broad seating treads, central abyss, no forest of identical roof-to-floor columns.
     floor(x,y,z,7.2,7.2,'stone');ids.push(node(x,y,z,4.2,'stone'));
     if(i%2===0&&i%8!==0)desk(x+Math.sin(a)*2.4,y,z+Math.cos(a)*2.4);
    }
    ids.forEach((id,i)=>connect(id,ids[(i+1)%32],false,'stone'));rings.push(ids);
   }
   for(let tier=0;tier<3;tier++)for(const i of [3,11,19,27])connect(rings[tier][i],rings[tier+1][i],true,'stone');
   attach(rings[3],true,'stone');
   for(const side of [-1,1]){for(const half of [-1,1])box(side*47,18,half*29,3,90,30);box(0,19,side*47,90,1,4,'stone','roof');}
   break;
  }
 }
 // A route point may enter an existing raised tread; its rest height is that tread, not a buried marker.
 for(const p of result.nodes) {
  let top=p.y;
  for(const v of result.volumes)if(v.solid&&v.role!=='roof'&&v.role!=='furniture'&&v.role!=='fragile'&&Math.abs(p.x-v.x)<v.w/2+.2&&Math.abs(p.z-v.z)<v.d/2+.2){const y=v.y+v.h/2;if(y>top&&y-p.y<=TRAVERSAL.rise+.01)top=y;}
  p.y=top;
 }
 for(const e of result.links){e.rise=Math.abs(result.nodes[e.a].y-result.nodes[e.b].y);e.action=e.gap>.15?'jump':e.rise>.28?'mantle':'walk';}
 // A small supported fragile side ledge is optional, never the sole route to a location.
 if(zone!=='entrance_amber'){
  const anchor=result.nodes[4];if(anchor)box(anchor.x-ox+2.4,anchor.y-BASE-.02,anchor.z-oz,.9,.14,1.2,'wood','fragile');
 }
 if(zone!=='entrance_amber'&&variant>0){
  // Seeded proportion grammars deform the entire solid architecture together
  // with its routes. Boundary exits remain exactly fixed for streaming seams.
  const deform=(v:number,scale:number)=>{const a=Math.abs(v);return Math.sign(v)*(a<=40?a*scale:a<56?40*scale+(a-40)*(56-40*scale)/16:a);};
  const sx=variant===1?.85:.8,sz=variant===1?.95:1.05;
  for(const v of result.volumes){const ax=deform(v.x-ox-v.w/2,sx),bx=deform(v.x-ox+v.w/2,sx),az=deform(v.z-oz-v.d/2,sz),bz=deform(v.z-oz+v.d/2,sz);v.x=ox+(ax+bx)/2;v.z=oz+(az+bz)/2;v.w=bx-ax;v.d=bz-az;}
  for(const n of result.nodes){const x=n.x-ox,z=n.z-oz,w=n.sizeX??n.w,d=n.sizeZ??n.w;n.sizeX=deform(x+w/2,sx)-deform(x-w/2,sx);n.sizeZ=deform(z+d/2,sz)-deform(z-d/2,sz);n.x=ox+deform(x,sx);n.z=oz+deform(z,sz);}
  const angle=variant*Math.PI/2,c=Math.round(Math.cos(angle)),s=Math.round(Math.sin(angle));
  for(const v of result.volumes){const x=v.x-ox,z=v.z-oz;v.x=ox+c*x-s*z;v.z=oz+s*x+c*z;if(variant%2){const w=v.w;v.w=v.d;v.d=w;}}
  for(const n of result.nodes){const x=n.x-ox,z=n.z-oz;n.x=ox+c*x-s*z;n.z=oz+s*x+c*z;if(variant%2){const w=n.sizeX;n.sizeX=n.sizeZ;n.sizeZ=w;}}
 }
 for(const p of result.nodes){const original=p.y;for(const v of result.volumes){const top=v.y+v.h/2;if(v.solid&&v.role!=='roof'&&v.role!=='furniture'&&v.role!=='fragile'&&Math.abs(p.x-v.x)<v.w/2+.24&&Math.abs(p.z-v.z)<v.d/2+.24&&top>p.y&&top-p.y<=TRAVERSAL.rise)p.y=top;}if(p.y>original+.01)result.volumes.push({x:p.x,y:p.y-36,z:p.z,w:p.sizeX??p.w,h:72,d:p.sizeZ??p.w,material:'book',role:'floor',solid:true});}

 for(const e of result.links){const a=result.nodes[e.a],b=result.nodes[e.b],dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);e.rise=Math.abs(a.y-b.y);if(length>0)e.gap=Math.max(0,length-(((a.sizeX??a.w)+(b.sizeX??b.w))*Math.abs(dx)+((a.sizeZ??a.w)+(b.sizeZ??b.w))*Math.abs(dz))/(2*length));e.action=e.gap>.15?'jump':e.rise>.28?'mantle':'walk';}
 encloseSpace(result);
 return result;
}
export function getSpace(mx:number,mz:number,seed:number):SpaceLayout {
 const study=libraryStudyEnabled();
 if(study&&(mx!==0||mz!==0))return {mx,mz,zone:'entrance_amber',variant:0,volumes:[],nodes:[],links:[],ports:[]};
 if(study&&mx===0&&mz===0){const key='library-study';let value=cache.get(key);if(!value){value=createLibraryStudy();cache.set(key,value);}return value;}
 const key=`${mx},${mz},${seed}`;let value=cache.get(key);if(value)return value;
 value=createSpace(mx,mz,seed);if(cache.size>=64)cache.delete(cache.keys().next().value!);cache.set(key,value);return value;
}
export function spacesInBounds(minX:number,maxX:number,minZ:number,maxZ:number,seed:number):SpaceLayout[]{
 const [ax,az]=spaceCoordinates(minX,minZ),[bx,bz]=spaceCoordinates(maxX,maxZ),out:SpaceLayout[]=[];
 for(let z=az;z<=bz;z++)for(let x=ax;x<=bx;x++)out.push(getSpace(x,z,seed));return out;
}
export function sampleSpaceSurface(x:number,z:number,seed:number):{top:number;wall:boolean;zone:ZoneId;roof:number|null;material:SpaceMaterial}|null {
 const [mx,mz]=spaceCoordinates(x,z);const layout=getSpace(mx,mz,seed);let top=-Infinity,material:SpaceMaterial='book',roof:number|null=null;
 for(const v of layout.volumes){
  if(Math.abs(x-v.x)>v.w/2||Math.abs(z-v.z)>v.d/2)continue;
  if(v.role==='roof'){roof=roof===null?v.y-v.h/2:Math.min(roof,v.y-v.h/2);continue;}
  if(v.solid&&v.role!=='furniture'&&v.role!=='fragile'&&v.y+v.h/2>top){top=v.y+v.h/2;material=v.material;}
 }
 return Number.isFinite(top)?{top,wall:top>8,zone:layout.zone,roof,material}:null;
}
