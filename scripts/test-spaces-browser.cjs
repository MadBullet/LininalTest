// Architectural review: real renderer, level-eye views, no zone-name overlays.
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const binary=require('@sparticuz/chromium').default;
(async()=>{
 require('node:fs').mkdirSync('.cache',{recursive:true});
 const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
 try{
  const page=await browser.newPage({viewport:{width:960,height:600}}),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.addInitScript(()=>{window.requestAnimationFrame=()=>0;});
  if(!process.env.FULL_STREAM)await page.route(/\/src\/world\/WorldGenerator\.ts/,async route=>{const r=await route.fetch();await route.fulfill({response:r,body:(await r.text()).replace('nearRadius = 4','nearRadius = 2').replace('farRadius = 5','farRadius = 1')});});
  await page.goto(process.env.GAME_URL||'http://127.0.0.1:5174',{waitUntil:'load',timeout:90000});
  await page.waitForFunction(()=>window.__liminalGame,null,{polling:100,timeout:90000});
  for(const zone of ['entrance_amber','enclosed_portals','lattice_canopy','vertigo_canyon','fluorescent_void','pale_birch_vault','cathedral_atrium','tilted_subsidence','catalog_well','monolith_collapse','paper_bindery','reading_amphitheater'].filter(zone=>!process.env.SPACE_REVIEW_ZONE||zone===process.env.SPACE_REVIEW_ZONE)){
   const result=await page.evaluate(async zone=>{
    const {getSpace}=await import('/src/world/SpatialArchitecture.ts');
    const {spaceTheme}=await import('/src/world/SpatialTheme.ts');
    const {Vector3}=await import('/node_modules/.vite/deps/three.js');
    const g=window.__liminalGame;g.restartDream(12481);g.hasStartedOnce=true;g.isPaused=true;
    for(const id of ['menu-overlay','death-screen','hud','sector-banner'])document.getElementById(id).classList.add('hidden');
    let tile=null;
    for(let z=-4;z<=4&&!tile;z++)for(let x=-4;x<=4;x++)if(spaceTheme(x,z,12481)===zone){tile={x,z};break;}
    if(!tile)throw Error('Missing family '+zone);
    const layout=getSpace(tile.x,tile.z,12481),cx=tile.x*112,cz=tile.z*112;
    let position=layout.nodes[4];
    if(zone==='reading_amphitheater')position=layout.nodes.filter(n=>Math.hypot(n.x-cx,n.z-cz)>34&&Math.hypot(n.x-cx,n.z-cz)<40).sort((a,b)=>b.y-a.y)[0];
    if(zone==='entrance_amber')position={x:0,y:0,z:5.2};
    const p=new Vector3(position.x,position.y+.02,position.z);
    g.player.feetPos.copy(p);g.world.preloadAround(p);
    g.camera.position.copy(p).add(new Vector3(0,1.7,0));
    let target=new Vector3(cx,-6,cz);
    if(zone==='cathedral_atrium')target.y=18;
    if(zone==='vertigo_canyon'||zone==='lattice_canopy')target.y=6;
    if(zone==='entrance_amber')target.set(0,-4,-30);
    if(zone==='reading_amphitheater')target.y=-11;
    g.camera.lookAt(target);
    g.player.yaw=g.camera.rotation.y;g.player.pitch=g.camera.rotation.x;g.player.flashLagYaw=g.player.yaw;g.player.flashLagPitch=g.player.pitch;
    g.player.toggleFlashlight(true);g.player.updateFlashlightTransform(.02);
    for(let i=0;i<25;i++)g.updateZoneAtmosphereAndAudio(.05);
    g.renderer.setPixelRatio(1);g.renderer.setSize(960,600);g.postProcessing.resize(960,600);g.camera.aspect=960/600;g.camera.updateProjectionMatrix();
    g.world.parkourBusy=true;g.world.updateLightsShiftsAndShadows(p,g.camera.getWorldDirection(new Vector3()),new Vector3(1,0,0),.016,0);
    g.atmosphere.uCameraPos.value.copy(g.camera.position);g.postProcessing.render(0,0);
    return {zone,volumes:layout.volumes.length,nodes:layout.nodes.length,links:layout.links.length,position:p.toArray(),draws:g.renderer.info.render.calls,colliders:[...g.world.nearChunks.values()].reduce((n,c)=>n+c.colliders.length,0)};
   },zone);
   console.log('SPACE',JSON.stringify(result));assert(result.colliders>0);
   await page.screenshot({path:'.cache/space-'+zone+'.png'});
  }
  assert.deepEqual(errors,[]);console.log('PASS: all 12 spatial families render with live collision geometry and no JS/WebGL errors');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
