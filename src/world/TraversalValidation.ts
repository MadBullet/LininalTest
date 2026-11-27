import type { SpaceLayout,SpaceNode,SpaceVolume } from './SpatialArchitecture';
import { TRAVERSAL } from './SpatialArchitecture';
export interface TraversalIssue {kind:'gap'|'rise'|'blocked'|'unsupported'|'disconnected';node?:number;edge?:number;detail:string;}
const RADIUS=.24,HEIGHT=1.8;
function overlapsBody(v:SpaceVolume,p:SpaceNode):boolean {
 return v.solid&&v.role!=='fragile'&&Math.abs(p.x-v.x)<v.w/2+RADIUS-.01&&Math.abs(p.z-v.z)<v.d/2+RADIUS-.01&&v.y-v.h/2<p.y+HEIGHT-.05&&v.y+v.h/2>p.y+.28;
}
/** Validate against the same solid primitives which create live colliders, not a separate occupancy mask. */
export function validateSpace(layout:SpaceLayout):TraversalIssue[]{
 const issues:TraversalIssue[]=[],adj=layout.nodes.map(()=>new Set<number>());
 for(const [i,e]of layout.links.entries()){
  if(e.gap>TRAVERSAL.gap+.01)issues.push({kind:'gap',edge:i,detail:`${e.gap.toFixed(3)}m`});
  if(e.rise>TRAVERSAL.rise+.01)issues.push({kind:'rise',edge:i,detail:`${e.rise.toFixed(3)}m`});
  const A=layout.nodes[e.a],B=layout.nodes[e.b],distance=Math.hypot(B.x-A.x,B.z-A.z);
  for(let d=.3;d<distance;d+=.3) {
   const t=d/distance,x=A.x+(B.x-A.x)*t,z=A.z+(B.z-A.z)*t;
   let y=A.y+(B.y-A.y)*t;
   // Mantles follow the physical tread; a flat jump gets a conservative 85cm apex.
   const ceiling=Math.max(A.y,B.y)+TRAVERSAL.rise;
   for(const v of layout.volumes)if(v.solid&&v.role!=='roof'&&v.role!=='furniture'&&Math.abs(x-v.x)<=v.w/2+.25&&Math.abs(z-v.z)<=v.d/2+.25){const top=v.y+v.h/2;if(top<=ceiling&&top>y)y=top;}
   if(e.gap>.4)y+=Math.sin(Math.PI*t)*.85;
   const body={id:-1,x,y,z,w:.48};
   const obstacle=layout.volumes.find(v=>overlapsBody(v,body)&&!(v.role==='roof'&&v.y-v.h/2>=y+.94));
   if(obstacle){issues.push({kind:'blocked',edge:i,detail:`swept body hits ${obstacle.role}/${obstacle.material} at ${x.toFixed(1)},${z.toFixed(1)}`});break;}
  }
  adj[e.a].add(e.b);adj[e.b].add(e.a);
 }
 for(const p of layout.nodes){
  const support=layout.volumes.some(v=>v.solid&&Math.abs(p.x-v.x)<=v.w/2+.2&&Math.abs(p.z-v.z)<=v.d/2+.2&&Math.abs(v.y+v.h/2-p.y)<.29);
  if(!support&&!(layout.zone==='entrance_amber'&&p.y===0&&Math.abs(p.z-layout.mz*112+2.6)<.01))issues.push({kind:'unsupported',node:p.id,detail:'no physical support'});
  const obstacle=layout.volumes.find(v=>overlapsBody(v,p)&&!(v.role==='roof'&&v.y-v.h/2>=p.y+.94));
  if(obstacle)issues.push({kind:'blocked',node:p.id,detail:`${obstacle.role}/${obstacle.material} at ${obstacle.x.toFixed(1)},${obstacle.z.toFixed(1)} top ${(obstacle.y+obstacle.h/2).toFixed(2)} vs ${p.y.toFixed(2)}`});
 }
 const seen=new Set<number>([layout.ports[0]]),todo=[layout.ports[0]];
 while(todo.length)for(const next of adj[todo.pop()!]??[])if(!seen.has(next)){seen.add(next);todo.push(next);}
 for(const p of layout.ports)if(!seen.has(p))issues.push({kind:'disconnected',node:p,detail:'unreachable exit'});
 return issues;
}
