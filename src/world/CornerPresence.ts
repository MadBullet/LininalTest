export interface ShadowWall {minX:number;maxX:number;minY:number;maxY:number;minZ:number;maxZ:number;}
interface Point {x:number;y:number;z:number;}
export interface CornerShadow {position:Point;hide:Point;}
/** Segment/AABB visibility, using the live colliders rather than old grid cells. */
function blocked(a:Point,b:Point,walls:ShadowWall[]):boolean {
 return walls.some(w=>{
  let near=0,far=1;
  for(const [axis,min,max]of [['x','minX','maxX'],['y','minY','maxY'],['z','minZ','maxZ']] as const){
   const delta=b[axis]-a[axis];
   if(Math.abs(delta)<1e-8){if(a[axis]<w[min]||a[axis]>w[max])return false;}
   else {let t1=(w[min]-a[axis])/delta,t2=(w[max]-a[axis])/delta;if(t1>t2)[t1,t2]=[t2,t1];near=Math.max(near,t1);far=Math.min(far,t2);if(near>far)return false;}
  }
  return near<.999&&far>.001;
 });
}
export function findCornerShadow(eye:Point,forward:Point,right:Point,walls:ShadowWall[],random:()=>number=Math.random):CornerShadow|null {
 const candidates:CornerShadow[]=[];
 for(const w of walls){
  if(w.maxY<eye.y+.4||w.minY>eye.y-1||w.maxX-w.minX<.7||w.maxZ-w.minZ<.7)continue;
  for(const sx of [-1,1])for(const sz of [-1,1]){
   const x=sx<0?w.minX+.22:w.maxX-.22,z=sz<0?w.minZ+.22:w.maxZ-.22;
   const dx=x-eye.x,dz=z-eye.z,distance=Math.hypot(dx,dz),dot=(dx*forward.x+dz*forward.z)/distance;
   if(distance<9||distance>25||dot<.56||dot>.84)continue;
   const center={x,y:eye.y,z};
   if(!blocked(eye,center,walls))continue;
   // At least one side must peek into visible space. Fully hidden appearances
   // and appearances through other walls are rejected.
   if([-1,1].every(side=>blocked(eye,{x:x+right.x*1.65*side,y:eye.y,z:z+right.z*1.65*side},walls)))continue;
   candidates.push({position:{x,y:eye.y-1.6,z},hide:{x:x-sx*.9,y:eye.y-1.6,z:z-sz*.9}});
  }
 }
 return candidates.length?candidates[Math.min(candidates.length-1,Math.floor(random()*candidates.length))]:null;
}
