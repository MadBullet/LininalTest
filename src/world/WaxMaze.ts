import * as THREE from 'three';
import type { AABBCollider } from './WorldGenerator';
export const WAX_ORIGIN=400000;
export interface WaxBlock {x:number;y:number;z:number;w:number;h:number;d:number;wall:boolean;}
export function createWaxMaze(seed:number,size=11):{blocks:WaxBlock[];edges:number[][];size:number}{
 let state=seed|1;const random=()=>{state^=state<<13;state^=state>>>17;state^=state<<5;return (state>>>0)/4294967296;};
 const edges:number[][]=[],seen=new Set([0]),stack=[0];
 while(stack.length){const a=stack.at(-1)!,x=a%size,z=Math.floor(a/size),options:number[]=[];
  for(const [dx,dz]of [[1,0],[-1,0],[0,1],[0,-1]]){const xx=x+dx,zz=z+dz,b=zz*size+xx;if(xx>=0&&zz>=0&&xx<size&&zz<size&&!seen.has(b))options.push(b);}
  if(!options.length){stack.pop();continue;}const b=options[Math.floor(random()*options.length)];seen.add(b);stack.push(b);edges.push([a,b]);
 }
 // A few reconnecting loops; navigation is not a single chain of dead ends.
 for(let z=0;z<size;z++)for(let x=0;x<size;x++)for(const [dx,dz]of [[1,0],[0,1]]){const a=z*size+x,b=(z+dz)*size+x+dx;if(x+dx<size&&z+dz<size&&random()<.18&&!edges.some(e=>e.includes(a)&&e.includes(b)))edges.push([a,b]);}
 const blocks:WaxBlock[]=[];
 const height=(x:number,z:number)=>100+Math.sin(x*.8)*2.4+Math.sin(z*.9)*1.5;
 const pad=(x:number,y:number,z:number,w:number,d:number)=>blocks.push({x,y:y-12,z,w,h:24,d,wall:false});
 const wall=(x:number,z:number,w:number,d:number)=>blocks.push({x,y:99,z,w,h:22,d,wall:true});
 for(let z=0;z<size;z++)for(let x=0;x<size;x++){
  const a=z*size+x,y=height(x,z);pad(x*10,y,z*10,a===0?6:a%7===0?2.8:3.4,a===0?6:3.4);
  if(a>0&&a%13===0)blocks.push({x:x*10,y:y+1.65,z:z*10,w:3.4,h:.35,d:1,wall:true});
  for(const [dx,dz]of [[1,0],[0,1]]){
   const b=(z+dz)*size+x+dx,open=x+dx<size&&z+dz<size&&edges.some(e=>e.includes(a)&&e.includes(b));
   if(open){for(const t of [1/3,2/3])pad((x+dx*t)*10,y+(height(x+dx,z+dz)-y)*t,(z+dz*t)*10,dx?2.2:3.4,dz?2.2:3.4);}
   else wall(x*10+dx*5,z*10+dz*5,dx?1:10,dz?1:10);
  }
  if(x===0)wall(-5,z*10,1,10);if(z===0)wall(x*10,-5,10,1);
 }
 return {blocks,edges,size};
}
function waxTexture():THREE.CanvasTexture {
 const canvas=document.createElement('canvas');canvas.width=canvas.height=512;
 const c=canvas.getContext('2d')!;c.fillStyle='#383538';c.fillRect(0,0,512,512);
 let seed=127;const r=()=>{seed=(Math.imul(seed,1664525)+1013904223)|0;return (seed>>>0)/4294967296;};
 for(let i=0;i<180;i++){
  const x=r()*512,y=r()*512,w=2+r()*19;
  const gradient=c.createLinearGradient(x,0,x+w,0);gradient.addColorStop(0,'#29272a');gradient.addColorStop(.55,'#454145');gradient.addColorStop(1,'#302d30');
  c.fillStyle=gradient;c.beginPath();c.ellipse(x,y,w,25+r()*120,(r()-.5)*.2,0,Math.PI*2);c.fill();
 }
 // Rare, unevenly buried impressions; no repeated row of explicit heads.
 for(let i=0;i<5;i++){
  const x=45+r()*420,y=55+r()*380,w=24+r()*20,h=w*(1.5+r()*.3);
  const g=c.createRadialGradient(x-w*.2,y,2,x,y,h);g.addColorStop(0,'#555055');g.addColorStop(.6,'#403b40');g.addColorStop(1,'#383538');
  c.fillStyle=g;c.beginPath();c.ellipse(x,y,w,h,(r()-.5)*.5,0,Math.PI*2);c.fill();
  c.filter='blur(3px)';c.fillStyle='#292629';
  for(const side of [-1,1]){c.beginPath();c.ellipse(x+side*w*.4,y-h*.16,w*.23,h*.1,side*.2,0,Math.PI*2);c.fill();}
  c.beginPath();c.ellipse(x,y+h*.43,w*.3,2,0,0,Math.PI*2);c.fill();c.filter='none';
  c.fillStyle='rgba(53,49,53,.4)';c.fillRect(x-w,y+h*.1,w*2,h*.2);
 }
 const texture=new THREE.CanvasTexture(canvas);texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.repeat.set(1,1);return texture;
}
export class WaxMaze {
 readonly group=new THREE.Group();readonly colliders:AABBCollider[]=[];
 constructor(scene:THREE.Scene,seed:number){
  const map=waxTexture(),wall=new THREE.MeshStandardMaterial({color:0xaba0ab,map,bumpMap:map,bumpScale:.32,roughnessMap:map,roughness:.48});
  const tread=new THREE.MeshStandardMaterial({color:0x494349,bumpMap:map,bumpScale:.07,roughness:.92});
  const geometry=new THREE.BoxGeometry(1,1,1),layout=createWaxMaze(seed);
  for(const isWall of [true,false]){
   const blocks=layout.blocks.filter(b=>b.wall===isWall),mesh=new THREE.InstancedMesh(geometry,isWall?wall:tread,blocks.length),matrix=new THREE.Matrix4();
   blocks.forEach((b,i)=>{matrix.compose(new THREE.Vector3(WAX_ORIGIN+b.x,b.y,WAX_ORIGIN+b.z),new THREE.Quaternion(),new THREE.Vector3(b.w,b.h,b.d));mesh.setMatrixAt(i,matrix);
    this.colliders.push({minX:WAX_ORIGIN+b.x-b.w/2,maxX:WAX_ORIGIN+b.x+b.w/2,minY:b.y-b.h/2,maxY:b.y+b.h/2,minZ:WAX_ORIGIN+b.z-b.d/2,maxZ:WAX_ORIGIN+b.z+b.d/2,surface:'wood',climbable:true});
   });this.group.add(mesh);
  }
  this.group.visible=false;scene.add(this.group);
 }
 dispose():void {this.group.removeFromParent();const geometries=new Set<THREE.BufferGeometry>(),materials=new Set<THREE.MeshStandardMaterial>(),textures=new Set<THREE.Texture>();this.group.traverse(o=>{if(o instanceof THREE.Mesh){geometries.add(o.geometry);materials.add(o.material);}});for(const m of materials){if(m.bumpMap)textures.add(m.bumpMap);m.dispose();}for(const t of textures)t.dispose();for(const g of geometries)g.dispose();}
}
