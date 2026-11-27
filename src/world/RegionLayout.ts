import { sampleZoneAt, type ZoneId } from './ZoneSystem';
import { hash2i } from '../math/SeededRandom';
const SIZE=128, BAY=16;
const mod=(v:number,n:number)=>((v%n)+n)%n;
export interface RegionCell {
  family:'hall'|'maze'; occupied:boolean; wall:boolean; route:boolean; gap:boolean;
  height:number; ceiling:number; regionX:number; regionZ:number;
}
const cache=new Map<string,Set<string>>();
const themes=new Map<string,ZoneId>();
function regionTheme(rx:number,rz:number,seed:number):ZoneId {
  const key=`${rx},${rz},${seed}`;
  let theme=themes.get(key);
  if(!theme) {
    theme=sampleZoneAt((rx*128+64)*1.9,-4.05+(rz*128+64)*1.9,seed).primary;
    if(themes.size>=128)themes.delete(themes.keys().next().value!);
    themes.set(key,theme);
  }
  return theme;
}
const edge=(a:number,b:number)=>a<b?`${a}:${b}`:`${b}:${a}`;
/** A connected 8x8 room graph, then reconnecting side branches rather than dead-end decoration. */
export function regionConnections(rx:number,rz:number,seed:number):Set<string> {
  const key=`${rx},${rz},${seed}`;
  const previous=cache.get(key);if(previous)return previous;
  const links=new Set<string>(),visited=new Set<number>([0]),stack=[0];
  while(stack.length) {
    const a=stack[stack.length-1],x=a%8,z=Math.floor(a/8);
    const neighbours=[x>0?a-1:-1,x<7?a+1:-1,z>0?a-8:-1,z<7?a+8:-1].filter(b=>b>=0&&!visited.has(b));
    if(!neighbours.length){stack.pop();continue;}
    neighbours.sort((b,c)=>hash2i(a,b,seed+rx*31+rz*73)-hash2i(a,c,seed+rx*31+rz*73));
    const b=neighbours[0];links.add(edge(a,b));visited.add(b);stack.push(b);
  }
  // Give every bay at least two exits, including tree leaves; add further long loops.
  for(let a=0;a<64;a++) {
    const x=a%8,z=Math.floor(a/8);
    const neighbours=[x>0?a-1:-1,x<7?a+1:-1,z>0?a-8:-1,z<7?a+8:-1].filter(b=>b>=0);
    for(const b of neighbours) {
      const degree=neighbours.filter(n=>links.has(edge(a,n))).length;
      if(degree<2||hash2i(a,b,seed+rx*19+rz*41+991)<.2)links.add(edge(a,b));
    }
  }
  if(cache.size>=128)cache.delete(cache.keys().next().value!);
  cache.set(key,links);return links;
}
/** Region architecture drives occupancy, not the previous 24-cell universal shelf mask. */
export function sampleRegion(gx:number,gz:number,seed:number):RegionCell {
  const rx=Math.floor(gx/SIZE),rz=Math.floor(gz/SIZE),x=mod(gx,SIZE),z=mod(gz,SIZE);
  const family=hash2i(rx,rz,seed+26003)<.5?'hall':'maze';
  const bx=Math.min(7,Math.floor(x/BAY)),bz=Math.min(7,Math.floor(z/BAY));
  const cx=bx*BAY+8,cz=bz*BAY+8;
  const dx=Math.abs(x-cx),dz=Math.abs(z-cz),node=bz*8+bx;
  const perimeter=x<=1||z<=1||x>=126||z>=126;
  // Boundary galleries have the same height on both sides of a region seam.
  let route=perimeter,wall=false,gap=false,height=0;
  if(family==='maze') {
    const links=regionConnections(rx,rz,seed);
    const horizontal=dz<=1&&((x<=cx&&(bx===0||links.has(edge(node,node-1))))||(x>=cx&&(bx===7||links.has(edge(node,node+1)))));
    const vertical=dx<=1&&((z<=cz&&(bz===0||links.has(edge(node,node-8))))||(z>=cz&&(bz===7||links.has(edge(node,node+8)))));
    route ||= horizontal||vertical;
    // Two readable single-cell jumps on selected long connections, with landing bays between.
    gap=route&&!perimeter&&((horizontal&&(mod(x,16)===2||mod(x,16)===5))||(vertical&&(mod(z,16)===2||mod(z,16)===5)))&&hash2i(bx,bz,seed+rx*53+rz*97)>.6;
    wall=!route;
    if(route&&!perimeter&&dx<=1&&dz<=1&&hash2i(bx,bz,seed+rx*43+rz*31+827)>.65)height=1.2;
  } else {
    // Huge negative space: galleries on full-depth book masses, nested courts and sparse piers.
    const theme=regionTheme(rx,rz,seed),r=Math.hypot(x-64,z-64);
    let gallery=mod(x,32)<=1||mod(z,32)<=1;
    const spine=Math.abs(x-64)<=1||Math.abs(z-64)<=1;
    const ring=(radius:number)=>Math.abs(r-radius)<=1.4;
    switch(theme) {
      case 'cathedral_atrium': gallery=spine||ring(34)||ring(54);break;
      case 'vertigo_canyon': gallery=[24,40,88,104].some(v=>Math.abs(x-v)<=1)||Math.abs(z-32)<=1||Math.abs(z-96)<=1;break;
      case 'reading_amphitheater':gallery=spine||ring(20)||ring(38)||ring(54);break;
      case 'monolith_collapse':gallery=spine||Math.abs(x-z)<=1||Math.abs(x+z-128)<=1;break;
      case 'paper_bindery':gallery=[24,48,72,96].some(v=>Math.abs(z-v)<=1)||Math.abs(x-16)<=1||Math.abs(x-112)<=1;break;
      case 'catalog_well':gallery=spine||[20,42,54].some(v=>Math.abs(Math.max(Math.abs(x-64),Math.abs(z-64))-v)<=1);break;
    }
    route ||= gallery;
    gap=route&&!perimeter&&(((mod(x,32)===12||mod(x,32)===16)&&mod(z,32)<=1)||((mod(z,32)===12||mod(z,32)===16)&&mod(x,32)<=1));
    wall=!route&&mod(x,32)>=15&&mod(x,32)<=17&&mod(z,32)>=15&&mod(z,32)<=17;
    height=perimeter?0:Math.min(2.4,Math.min(x,z,127-x,127-z)*.08);
    if(!perimeter&&route&&((mod(z,32)<=1&&mod(x,32)>=19&&mod(x,32)<=24)||(mod(x,32)<=1&&mod(z,32)>=19&&mod(z,32)<=24)))height+=1.2;
    if(theme==='reading_amphitheater'&&!perimeter)height=Math.floor(Math.min(x,z,127-x,127-z)/6)*.24;
  }
  if(perimeter&&(((x<=1||x>=126)&&(z===40||z===44))||((z<=1||z>=126)&&(x===40||x===44)))) {gap=true;wall=false;}
  return {family,occupied:(route&&!gap)||wall,wall,route:route&&!gap,gap,height,
    ceiling:family==='hall'?48+hash2i(rx,rz,seed+7)*30:5.8+hash2i(bx,bz,seed+17)*3.2,regionX:rx,regionZ:rz};
}
