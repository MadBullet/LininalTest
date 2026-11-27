const assert=require('node:assert/strict'),{chromium}=require('playwright-core'),binary=require('@sparticuz/chromium').default;
(async()=>{const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});try{
 const page=await browser.newPage();await page.addInitScript(()=>window.requestAnimationFrame=()=>0);
 await page.route(/\/src\/world\/WorldGenerator\.ts/,async route=>{const r=await route.fetch();await route.fulfill({response:r,body:(await r.text()).replace('nearRadius = 4','nearRadius = 1').replace('farRadius = 5','farRadius = 1')});});
 await page.goto(process.env.GAME_URL||'http://127.0.0.1:5174',{waitUntil:'load',timeout:90000});await page.waitForFunction(()=>window.__liminalGame,null,{polling:100,timeout:90000});
 const result=await page.evaluate(async live=>{
  const {createSpace,getSpace}=await import('/src/world/SpatialArchitecture.ts'),{SPACE_ZONES}=await import('/src/world/SpatialTheme.ts');
  const g=window.__liminalGame,p=g.player,world=g.world,query=world.queryCollidersNear.bind(world),sound=p.sound;
  g.restartDream(12481);
  const failures=[];let successes=0;
  try{p.sound=new Proxy({},{get:()=>()=>{}});p.personalAbyss=true;
   for(const zone of ['entrance_amber',...SPACE_ZONES]){
    let layout=null;if(live)for(let z=-3;z<=3&&!layout;z++)for(let x=-3;x<=3;x++){const candidate=getSpace(x,z,12481);if(candidate.zone===zone){layout=candidate;break;}}
    const l=layout??createSpace(0,0,12481,zone),cols=l.volumes.filter(v=>v.solid&&v.role!=='fragile').map(v=>({minX:v.x-v.w/2,maxX:v.x+v.w/2,minY:v.y-v.h/2,maxY:v.y+v.h/2,minZ:v.z-v.d/2,maxZ:v.z+v.d/2,surface:'wood',climbable:true}));
    if(zone==='entrance_amber')cols.push(...world.entranceColliders);
    if(!live)world.queryCollidersNear=(ax,bx,az,bz,out)=>{out.length=0;for(const c of cols)if(c.minX<bx&&c.maxX>ax&&c.minZ<bz&&c.maxZ>az)out.push(c);};
    const edges=[...l.links.filter(e=>e.action==='jump').slice(0,2),...l.links.filter(e=>e.action==='mantle').slice(0,2)];
    for(const e of edges)for(const reverse of [false,true]){
     const a=l.nodes[reverse?e.b:e.a],b=l.nodes[reverse?e.a:e.b];p.resetToEntrance();p.personalAbyss=true;p.feetPos.set(a.x,a.y+.02,a.z);p.keys.clear();p.keys.add('KeyW');p.keys.add('Space');if(b.y-a.y>.8)p.keys.add('ShiftLeft');let passed=false;
     for(let i=0;i<600;i++){
      const dx=b.x-p.feetPos.x,dz=b.z-p.feetPos.z,dist=Math.hypot(dx,dz);
      if(dist<.75&&Math.abs(p.feetPos.y-b.y)<.3&&p.grounded){passed=true;break;}
      p.yaw=Math.atan2(-dx,-dz);
      if(dist<.65)p.keys.delete('KeyW');else p.keys.add('KeyW');
      const landingHalf=dist>0?((b.sizeX??b.w)*Math.abs(dx)+(b.sizeZ??b.w)*Math.abs(dz))/(2*dist):0;
      if(p.grounded&&dist>1&&dist<Math.max(2.7,landingHalf+1.3))p.jumpBufferTimer=.1;
      p.stepNormalParkour(1/120);
      if(p.feetPos.y<Math.min(a.y,b.y)-5)break;
     }
     if(passed)successes++;else failures.push({zone,reverse,action:e.action,gap:e.gap,rise:e.rise,a:a.id,b:b.id,end:p.feetPos.toArray()});
    }
   }
  }finally{world.queryCollidersNear=query;p.sound=sound;p.personalAbyss=false;p.keys.clear();p.resetToEntrance();}
  return {successes,failures};
 },Boolean(process.env.LIVE_COLLISIONS));console.log(JSON.stringify(result,null,2));assert.equal(result.failures.length,0);
 }finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
