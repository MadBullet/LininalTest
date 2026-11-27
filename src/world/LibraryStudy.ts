import type { SpaceLayout, SpaceMaterial } from './SpatialArchitecture';

/** A deliberately finite composition for review before rebuilding the infinite grammar.
 * Independent of the old point-grid/envelope. Everything solid is also queryable physics.
 */
export function createLibraryStudy():SpaceLayout {
 const l:SpaceLayout={mx:0,mz:0,zone:'entrance_amber',variant:0,volumes:[],nodes:[],links:[],ports:[]};
 const box=(x:number,y:number,z:number,w:number,h:number,d:number,material:SpaceMaterial='wood',role:'mass'|'floor'|'roof'='mass')=>l.volumes.push({x,y,z,w,h,d,material,role,solid:true});
 const shelf=(x:number,z:number,width:number,height:number,alongZ=false,base=0)=>{
  const part=(u:number,y:number,v:number,w:number,h:number,d:number,mat:SpaceMaterial='wood')=>box(x+(alongZ?v:u),base+y,z+(alongZ?u:v),alongZ?d:w,h,alongZ?w:d,mat);
  part(-width/2+.07,height/2,0,.14,height,.85);part(width/2-.07,height/2,0,.14,height,.85);
  part(0,height/2,.39,width,height,.07);
  for(let y=.12;y<height;y+=.52){
   part(0,y,0,width,.09,.9);
   let u=-width/2+.2,index=0;
   while(u<width/2-.23){const w=.085+(index%4)*.022,h=.29+(index%5)*.023;
    // Shallow setbacks and incomplete rows, not one book-textured wall.
    if(index%17!==9)part(u+w/2,y+.045+h/2,-.08+(index%3)*.025,w,h,.42,index%6===0?'pale':index%3===0?'paper':'book');
    u+=w+.025;index++;
   }
  }
  part(0,height+.04,0,width,.16,1);
 };
 const node=(x:number,y:number,z:number,w=3.2,d=3.2)=>{const id=l.nodes.length;l.nodes.push({id,x,y,z,w,sizeX:w,sizeZ:d});return id;};
 const link=(a:number,b:number,gap=0)=>l.links.push({a,b,gap,rise:Math.abs(l.nodes[a].y-l.nodes[b].y),action:gap>.15?'jump':'walk'});
 // First room: grounded, short alternating views. Openings are gaps between shelves.
 box(0,-.18,-3,24,.36,24,'stone','floor');
 for(const x of [-12,12])shelf(x,-3,24,5.2,true);
 for(const z of [9,-15]){shelf(-8,z,8,5.2);shelf(8,z,8,5.2);}
 shelf(-3,1,13,3.2);shelf(3,-7,13,3.7);
 const a=node(0,.02,5),b=node(6,.02,5),c=node(6,.02,-3),d=node(-6,.02,-3),e=node(-6,.02,-11),f=node(0,.02,-11);
 for(const [u,v]of [[a,b],[b,c],[c,d],[d,e],[e,f]])link(u,v);
 // Second room: stacked perimeter galleries around a real open central shaft.
 // Room geometry is composed BEFORE furnishings; no blanket floor across the void.
 for(const x of [-16,16])shelf(x,-31,32,21,true,-8);
 for(const z of [-15,-47]){shelf(-10,z,12,21,false,-8);shelf(10,z,12,21,false,-8);}
 box(0,-.18,-17,30,.36,4,'stone','floor');
 const entry=node(-12,.02,-17,8,4);const turn=node(0,.02,-17,4,4);link(f,turn);link(turn,entry);
 // Mandatory ascending shelf tops: broad caps, 1.2 m gaps, modest 0.65 m rises.
 let previous=entry;
 for(let i=0;i<5;i++){
  const z=-21.8-i*4.4,y=.65*(i+1),x=-12;
  shelf(x,z,8,12,false,y-12.12);
  box(x,y-.08,z,8,.16,3.2,'wood','floor');
  const next=node(x,y,z,8,3.2); // cap depth is one metre; take-off/landing is explicit
  link(previous,next,1.2);previous=next;
 }
 // Final landing closes the study. No invisible connection to the old grammar.
 box(-12,3.07,-44,8,.36,4,'wood','floor');const end=node(-12,3.25,-44,8,4);link(previous,end,1);
 // Upper wall backing closes the room above the lower occupied bookcases.
 for(const x of [-16,16])box(x,8.3,-31,.18,10.6,32,'wood');
 box(0,8.3,-47,32,10.6,.18,'wood');
 box(0,8.3,-15,32,10.6,.18,'wood');
 // Several vertical levels are visible but not all are reachable in this first study.
 for(const x of [12.5]){box(x,1,-31,3,.22,26,'wood','floor');box(x,5,-31,3,.22,26,'wood','floor');}
 // Non-flat ceiling: structural ribs and closely spaced book-bearing coffers.
 for(let z=8;z>-48;z-=2){const y=z>-15?5.8:12+(Math.round(-z)%3)*.4;box(0,y,z,33,.35,.25,'wood','roof');}
 for(let x=-16;x<=16;x+=2)box(x,13,-20,.32,.5,57,'wood','roof');
 // Opaque ceiling belongs to the room, not a distant sky plane.
 box(0,6.3,-3,25,.35,24,'wood','roof');box(0,13.7,-31,33,.35,32,'wood','roof');
 return l;
}

export function libraryStudyEnabled():boolean {
 return typeof window!=='undefined'&&typeof URLSearchParams!=='undefined'&&!!window.location&&new URLSearchParams(window.location.search).get('study')==='1';
}
