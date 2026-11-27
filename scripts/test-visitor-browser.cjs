const assert=require('node:assert/strict'),{chromium}=require('playwright-core'),binary=require('@sparticuz/chromium').default;
(async()=>{
 const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
 try{
  require('node:fs').mkdirSync('.cache',{recursive:true});
  const page=await browser.newPage({viewport:{width:960,height:600}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.addInitScript(()=>{window.requestAnimationFrame=()=>0;});
  await page.route(/\/src\/world\/WorldGenerator\.ts/,async route=>{const r=await route.fetch();await route.fulfill({response:r,body:(await r.text()).replace('nearRadius = 4','nearRadius = 1').replace('farRadius = 5','farRadius = 1')});});
  await page.goto(process.env.GAME_URL||'http://127.0.0.1:5174',{waitUntil:'load',timeout:90000});
  await page.waitForFunction(()=>window.__liminalGame,null,{polling:100,timeout:90000});
  const result=await page.evaluate(async()=>{
   const g=window.__liminalGame;g.restartDream(12481);g.hasStartedOnce=true;g.isPaused=true;
   for(const id of ['menu-overlay','death-screen','hud','sector-banner'])document.getElementById(id).classList.add('hidden');
   const before=g.player.feetPos.clone(),seed=g.world.getSeed();
   const {Vector3}=await import('/node_modules/.vite/deps/three.js');
   g.visitor.active=true;g.visitor.visitor.visible=true;g.visitor.visitor.position.set(0,.02,3.5);
   g.visitor.path=[new Vector3(0,.02,5.2)];g.visitor.repath=999;
   const stationary=g.visitor.visitor.position.clone();
   g.visitor.update(.1,new Vector3(0,0,-1));
   if(g.visitor.visitor.position.distanceTo(stationary)>.001)throw Error('moved under direct gaze');
   g.visitor.update(.5,new Vector3(0,0,1));
   if(g.visitor.transition!==1)throw Error('unobserved capture did not trigger');
   g.visitor.update(.5,new Vector3(0,0,1));
   g.visitor.update(.5,new Vector3(0,0,1));
   if(!g.visitor.inside||!g.player.personalAbyss||!g.world.personalColliders)throw Error('realm not entered');
   g.player.toggleFlashlight(true);g.player.yaw=.45;g.player.pitch=0;
   for(let i=0;i<120;i++)g.player.update(1/120,i/120);
   const landed=g.player.feetPos.y;
   if(landed<99.9||landed>100.1)throw Error('spawn floor collision '+landed);
   g.updateZoneAtmosphereAndAudio(.05);g.atmosphere.uCameraPos.value.copy(g.camera.position);
   g.postProcessing.render(0,0);
   return {landed,seed,before:before.toArray(),colliders:g.world.personalColliders.length};
  });
  await page.screenshot({path:'.cache/wax-maze.png'});
  const returned=await page.evaluate(()=>{
   const g=window.__liminalGame;g.player.feetPos.y=92;g.player.velocity.y=-20;
   g.visitor.update(.016,g.camera.getWorldDirection(g.camForward));
   return {inside:g.visitor.inside,personal:g.player.personalAbyss,colliders:g.world.personalColliders,fall:g.player.fallPhase,position:g.player.feetPos.toArray(),seed:g.world.getSeed()};
  });
  assert.equal(returned.inside,false);assert.equal(returned.personal,false);assert.equal(returned.colliders,null);assert.equal(returned.fall,'none');assert.equal(result.seed,returned.seed);assert(Math.hypot(...returned.position)<100);
  // Reset during a personal visit must dispose the maze and restore main physics.
  await page.evaluate(()=>{const g=window.__liminalGame;g.visitor.enter();g.restartDream(91);if(g.visitor.inside||g.player.personalAbyss||g.world.personalColliders)throw Error('reset leaked realm');});
  assert.deepEqual(errors,[]);console.log('PASS browser: wax rendering, real player floor collision, nonfatal abyss return, seed preservation, reset cleanup',result,returned);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
