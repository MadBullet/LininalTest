const {chromium}=require('playwright-core');
const binary=require('@sparticuz/chromium').default;
(async()=>{
 require('node:fs').mkdirSync('.cache',{recursive:true});
 const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
 const page=await browser.newPage({viewport:{width:640,height:420}});
 const errors=[];
 await page.addInitScript(()=>{window.requestAnimationFrame=()=>0;});
 await page.route(/\/src\/world\/WorldGenerator\.ts/, async route=>{const r=await route.fetch();const body=(await r.text()).replace('nearRadius = 4','nearRadius = 1').replace('farRadius = 5','farRadius = 1');await route.fulfill({response:r,body});});
 page.on('crash',()=>console.error('PAGE CRASH')); 
 page.on('pageerror',e=>{errors.push(e.message);console.error('PAGEERROR',e.message)});
 page.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.error('CONSOLE',m.text().slice(0,1000))}});
 await page.goto(process.env.GAME_URL || 'http://127.0.0.1:5173',{waitUntil:'load',timeout:180000});
 await page.waitForFunction(()=>window.__liminalGame,null,{timeout:90000});
 await page.evaluate(()=>window.__liminalGame.restartDream(12481));
 console.log('READY',await page.evaluate(()=>{const g=window.__liminalGame;return {draws:g.renderer.info.render.calls,geometries:g.renderer.info.memory.geometries}}));
 await page.screenshot({path:'.cache/v006-entrance.png'});
 for(const zone of ['paper_bindery','reading_amphitheater','cathedral_atrium','catalog_well','enclosed_portals','lattice_canopy','vertigo_canyon','fluorescent_void','pale_birch_vault','tilted_subsidence','monolith_collapse']) {
   const result=await page.evaluate(async zone=>{
     const {sampleZoneAt}=await import('/src/world/ZoneSystem.ts');
     const {nearMainRoute}=await import('/src/world/LibraryLayout.ts');
     const {Vector3}=await import('/node_modules/.vite/deps/three.js');
     const g=window.__liminalGame;
     g.world.nearRadius=1;g.world.farRadius=1;g.isPaused=true;g.hasStartedOnce=true;
     let found=null;
     for(let z=-240;z<=240&&!found;z+=(zone==='paper_bindery'?1:4))for(let x=-240;x<=240;x+=(zone==='paper_bindery'?1:4)){
       if(sampleZoneAt(x*1.9,-4.05+z*1.9,g.world.getSeed()).primary!==zone)continue;
       if(sampleZoneAt(x*1.9+15,-4.05+z*1.9-15,g.world.getSeed()).primary!==zone)continue;
       const candidate=g.world.evaluateGridCell(x,z);
       if(!candidate.occupied||candidate.pierceCeiling||candidate.slideBeamBottomY!==null)continue;
       if(zone==='paper_bindery'&&(candidate.zoneId!=='paper_bindery'||nearMainRoute(x,z,2)||candidate.mainRoute||((x%3)+3)%3!==1||((z%3)+3)%3!==1))continue;
       found={x,z};break;
     }
     if(!found)throw Error('Zone not found '+zone);
     const c=g.world.evaluateGridCell(found.x,found.z);
     const p=new Vector3(found.x*1.9,c.topY,-4.05+found.z*1.9);
     g.player.feetPos.copy(p);g.world.preloadAround(p);
     g.camera.position.copy(p).add(new Vector3(0,1.72,0));
     g.camera.lookAt(p.clone().add(new Vector3(6,1,-18)));
     for(let i=0;i<20;i++)g.updateZoneAtmosphereAndAudio(.05);
     g.atmosphere.uCameraPos.value.copy(g.camera.position);
     g.renderer.setPixelRatio(1);g.renderer.setSize(640,420);g.camera.aspect=640/420;g.camera.updateProjectionMatrix();g.postProcessing.resize(640,420);
     g.postProcessing.render(0,0);
     document.querySelectorAll('#menu-overlay,#hud,#sector-banner,#fullscreen-toast').forEach(e=>e.style.display='none');
     return {zone,...found,height:c.topY,geometries:g.renderer.info.memory.geometries,meshes:g.scene.children.length};
   },zone);
   console.log('ZONE',JSON.stringify(result));
   await page.screenshot({path:'.cache/v006-'+zone+'.png'});
   if(zone==='paper_bindery') {
     console.log('PAPER CLOSE',await page.evaluate(async()=>{
       const {Matrix4,Vector3}=await import('/node_modules/.vite/deps/three.js');
       const g=window.__liminalGame;let target=null;
       for(const chunk of g.world.nearChunks.values()) chunk.group.traverse(obj=>{
         if(!target&&obj.isInstancedMesh&&obj.material===g.world.paperEdgeMat){const m=new Matrix4();obj.getMatrixAt(0,m);target=new Vector3().setFromMatrixPosition(m);}
       });
       if(!target)throw Error('No layered paper stacks in paper zone');
       g.camera.position.copy(target).add(new Vector3(-1.2,1.3,2.4));g.camera.lookAt(target);
       g.player.yaw=g.camera.rotation.y;g.player.pitch=g.camera.rotation.x;
       g.player.flashLagYaw=g.player.yaw;g.player.flashLagPitch=g.player.pitch;
       g.player.toggleFlashlight(true);g.player.updateFlashlightTransform(.05);
       g.atmosphere.uCameraPos.value.copy(g.camera.position);g.postProcessing.render(0,0);
       return target.toArray();
     }));
     await page.screenshot({path:'.cache/v006-paper-close.png'});
   }
 }
 console.log('ANOMALY',await page.evaluate(async()=>{
   const {sampleAnomalyRoom}=await import('/src/world/LibraryLayout.ts');
   const {Vector3}=await import('/node_modules/.vite/deps/three.js');const g=window.__liminalGame;
   let room=null;for(let z=-5;z<=5&&!room;z++)for(let x=-5;x<=5;x++){room=sampleAnomalyRoom(x*96+12,z*96+12,g.world.getSeed());if(room)break;}
   if(!room)throw Error('No anomaly room');
   const c=g.world.evaluateGridCell(room.gx,room.gz),p=new Vector3(room.gx*1.9,c.topY,-4.05+room.gz*1.9);
   g.player.feetPos.copy(p);g.world.preloadAround(p);
   g.camera.position.copy(p).add(new Vector3(0,1.72,0));g.camera.lookAt(p.clone().add(new Vector3(0,8,-12)));
   g.player.yaw=g.camera.rotation.y;g.player.pitch=g.camera.rotation.x;g.player.flashLagYaw=g.player.yaw;g.player.flashLagPitch=g.player.pitch;g.player.updateFlashlightTransform(.05);
   for(let i=0;i<20;i++)g.updateZoneAtmosphereAndAudio(.05);
   g.atmosphere.uCameraPos.value.copy(g.camera.position);
   g.world.spawnVisualPresence('dust_trace',p,new Vector3(0,0,-1),new Vector3(1,0,0));
   g.world.updatePresence(.01,p.clone().add(new Vector3(20,0,0)),new Vector3(0,0,-1),new Vector3(1,0,0));
   g.world.updatePresence(.01,p,new Vector3(0,0,-1),new Vector3(1,0,0));
   g.sound.init();g.sound.setPresenceContext(.8,1,true);g.sound.playFootstepRustleVariant(2,.4);
   g.postProcessing.render(0,0);return {kind:room.kind,traceCount:g.world.visualPresences.length};
 }));
 await page.screenshot({path:'.cache/v006-anomaly.png'});
 console.log('ERRORS',JSON.stringify(errors));
 await browser.close();
 if(errors.length)throw Error('Browser errors detected: '+errors.join('\n')); 
})().catch(e=>{console.error(e);process.exit(1)});
