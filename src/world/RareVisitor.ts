import * as THREE from 'three';
import type { PlayerController } from '../player/PlayerController';
import type { WorldGenerator } from './WorldGenerator';
import { getSpace } from './SpatialArchitecture';
import { spaceCoordinates } from './SpatialTheme';
import { WaxMaze,WAX_ORIGIN } from './WaxMaze';

/** One rare roll per uninterrupted dark wait, not a guaranteed one-minute spawn. */
export class DarkWait {
 idle=0;cooldown=0;private threshold:number;
 constructor(private random:()=>number=Math.random){this.threshold=60+random()*60;}
 update(dt:number,still:boolean,dark:boolean):boolean {
  this.cooldown=Math.max(0,this.cooldown-dt);
  if(!still||!dark){this.idle=0;return false;}
  if(this.cooldown>0)return false;
  this.idle+=dt;
  if(this.idle<this.threshold)return false;
  this.idle=0;this.threshold=60+this.random()*60;this.cooldown=180+this.random()*180;
  return this.random()<.08;
 }
 protect():void {this.idle=0;this.cooldown=1200;}
}
export class RareVisitor {
 public inside=false;
 public readonly returnPosition=new THREE.Vector3();
 private wait=new DarkWait();
 private previous=new THREE.Vector3();
 private visitor=new THREE.Group();
 private active=false;private age=0;private repath=0;private path:THREE.Vector3[]=[];
 private maze:WaxMaze|null=null;
 private savedYaw=0;private savedPitch=0;
 private transition=0;
 constructor(private scene:THREE.Scene,private world:WorldGenerator,private player:PlayerController){
  const material=new THREE.MeshBasicMaterial({color:0x060508,transparent:true,opacity:.88});
  material.onBeforeCompile=shader=>{shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',`vec3 transformed=position;transformed.x+=sin(position.y*6.+position.z*3.)*.13;transformed.z+=sin(position.x*7.+position.y*5.)*.11;`);};
  for(let i=0;i<3;i++){const mesh=new THREE.Mesh(new THREE.IcosahedronGeometry(1,2),material);mesh.scale.set(.35+i*.07,.9-i*.13,.25);mesh.position.set((i-1)*.17,1.15+(i%2)*.2,0);this.visitor.add(mesh);}
  this.visitor.visible=false;scene.add(this.visitor);this.previous.copy(player.feetPos);
 }
 get curtain():number {return this.transition>0?Math.sin(this.transition*Math.PI):0;}
 reset():void {if(this.inside)this.leave();this.active=false;this.visitor.visible=false;this.path=[];this.wait=new DarkWait();this.transition=0;this.previous.copy(this.player.feetPos);this.maze?.dispose();this.maze=null;}
 private route(from:THREE.Vector3,to:THREE.Vector3):THREE.Vector3[]{
  const [mx,mz]=spaceCoordinates(to.x,to.z),points:THREE.Vector3[]=[],adj:number[][]=[],keys=new Map<string,number>();
  for(let z=mz-1;z<=mz+1;z++)for(let x=mx-1;x<=mx+1;x++){
   const layout=getSpace(x,z,this.world.getSeed()),ids:number[]=[];
   for(const n of layout.nodes){const key=`${n.x.toFixed(3)},${n.y.toFixed(3)},${n.z.toFixed(3)}`;let id=keys.get(key);if(id===undefined){id=points.length;keys.set(key,id);points.push(new THREE.Vector3(n.x,n.y,n.z));adj.push([]);}ids.push(id);}
   for(const e of layout.links){adj[ids[e.a]].push(ids[e.b]);adj[ids[e.b]].push(ids[e.a]);}
  }
  const nearest=(p:THREE.Vector3)=>points.reduce((best,n,i)=>n.distanceToSquared(p)<points[best].distanceToSquared(p)?i:best,0);
  const start=nearest(from),end=nearest(to),previous=new Map<number,number>([[start,-1]]),queue=[start];
  for(let i=0;i<queue.length&&!previous.has(end);i++)for(const n of adj[queue[i]])if(!previous.has(n)){previous.set(n,queue[i]);queue.push(n);}
  if(!previous.has(end))return [];
  const result:THREE.Vector3[]=[];for(let n=end;n!==-1;n=previous.get(n)!)result.unshift(points[n]);
  return result;
 }
 private watched(forward:THREE.Vector3):boolean {
  const eye=this.player.camera.position,delta=this.visitor.position.clone().add(new THREE.Vector3(0,1.2,0)).sub(eye),distance=delta.length();
  // Freeze whenever any part could enter the view, not just the center pixel.
  if(delta.normalize().dot(forward)<Math.cos(THREE.MathUtils.degToRad(this.player.camera.fov*.85)))return false;
  const walls:import('./WorldGenerator').AABBCollider[]=[];
  this.world.queryCollidersNear(Math.min(eye.x,this.visitor.position.x),Math.max(eye.x,this.visitor.position.x),Math.min(eye.z,this.visitor.position.z),Math.max(eye.z,this.visitor.position.z),walls);
  const ray=new THREE.Ray(eye,delta),hit=new THREE.Vector3();
  return !walls.some(w=>ray.intersectBox(new THREE.Box3(new THREE.Vector3(w.minX,w.minY,w.minZ),new THREE.Vector3(w.maxX,w.maxY,w.maxZ)),hit)&&hit.distanceTo(eye)<distance-.5);
 }
 private enter():void {
  this.returnPosition.copy(this.player.feetPos);this.savedYaw=this.player.yaw;this.savedPitch=this.player.pitch;
  this.active=false;this.visitor.visible=false;this.path=[];
  if(!this.maze)this.maze=new WaxMaze(this.scene,this.world.getSeed());
  this.inside=true;this.maze.group.visible=true;this.world.personalColliders=this.maze.colliders;
  this.player.personalAbyss=true;this.player.teleportTo(new THREE.Vector3(WAX_ORIGIN,100.03,WAX_ORIGIN));
  this.wait.protect();
 }
 leave():void {
  this.inside=false;if(this.maze)this.maze.group.visible=false;
  this.world.personalColliders=null;this.player.personalAbyss=false;
  this.world.preloadAround(this.returnPosition);
  const safe=this.world.findRecoveryPosition(this.returnPosition)??new THREE.Vector3(0,.02,5.2);
  this.player.teleportTo(safe);this.player.yaw=this.savedYaw;this.player.pitch=this.savedPitch;this.wait.protect();
 }
 update(dt:number,forward:THREE.Vector3):void {
  const p=this.player.feetPos;
  if(this.transition>0){this.transition=Math.max(0,this.transition-dt/.9);if(this.transition<=.5&&!this.inside)this.enter();return;}
  if(this.inside){if(p.y<93)this.leave();return;}
  if(this.player.fallPhase!=='none'){this.active=false;this.visitor.visible=false;this.previous.copy(p);return;}
  const still=p.distanceToSquared(this.previous)<.0036&&this.player.grounded;if(!still)this.previous.copy(p);
  if(!this.active){
   if(!this.wait.update(dt,still,!this.player.isFlashlightOn()))return;
   const [mx,mz]=spaceCoordinates(p.x,p.z),layout=getSpace(mx,mz,this.world.getSeed());
   const candidates=layout.nodes.filter(n=>{const delta=new THREE.Vector3(n.x-p.x,n.y-p.y,n.z-p.z),distance=delta.length();return distance>12&&distance<24&&delta.normalize().dot(forward)<-.2;});
   if(!candidates.length)return;
   const n=candidates[Math.floor(Math.random()*candidates.length)];this.visitor.position.set(n.x,n.y,n.z);this.path=this.route(this.visitor.position,p);
   if(!this.path.length)return;
   this.active=true;this.age=0;this.repath=0;this.visitor.visible=true;return;
  }
  this.age+=dt;
  if(this.age>180||this.visitor.position.distanceTo(p)>85){this.active=false;this.visitor.visible=false;this.wait.protect();return;}
  if(this.watched(forward))return;
  this.repath-=dt;if(this.repath<=0){this.path=this.route(this.visitor.position,p);this.repath=2;}
  while(this.path.length&&this.visitor.position.distanceTo(this.path[0])<.12)this.path.shift();
  const target=this.path[0];if(target){const delta=target.clone().sub(this.visitor.position),distance=delta.length();this.visitor.position.addScaledVector(delta,Math.min(1,dt*1.4/Math.max(.001,distance)));}
  else {
   // Finish the approach on broad landings instead of stopping forever at the
   // nearest graph marker. The final segment must have live support/headroom.
   const delta=p.clone().sub(this.visitor.position);delta.y=0;
   const next=this.visitor.position.clone().addScaledVector(delta,Math.min(1,dt*1.4/Math.max(.001,delta.length())));
   const colliders:import('./WorldGenerator').AABBCollider[]=[];
   this.world.queryCollidersNear(next.x-.25,next.x+.25,next.z-.25,next.z+.25,colliders);
   const support=colliders.filter(c=>c.minX<=next.x&&c.maxX>=next.x&&c.minZ<=next.z&&c.maxZ>=next.z&&Math.abs(c.maxY-next.y)<1.15).sort((a,b)=>b.maxY-a.maxY)[0];
   if(support&&!colliders.some(c=>c!==support&&c.maxY>support.maxY+.28&&c.minY<support.maxY+1.8)){next.y=support.maxY;this.visitor.position.copy(next);}
  }
  if(this.visitor.position.distanceTo(p)<1.15&&this.player.grounded){this.transition=1;}
 }
}
