// Optional: two real renderers + native TCP/IPC adapter. No Electron shell/Porthole claims.
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const binary=require('@sparticuz/chromium').default;
const {installCoopIPC}=require('../electron/coop-ipc.cjs');
(async()=>{
 const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
 const bridges=[],errors=[];
 try {
  async function client() {
   const page=await browser.newPage({viewport:{width:800,height:600}});
   const wait=page.waitForFunction.bind(page);page.waitForFunction=(fn,arg,options)=>wait(fn,arg,{polling:100,timeout:45000,...options});
   page.on('pageerror',error=>errors.push(error.message));
   let request,send;
   const win={isDestroyed:()=>page.isClosed(),webContents:{send:(_channel,value)=>{page.evaluate(value=>window.__coopListeners.forEach(fn=>fn(value)),value).catch(error=>errors.push(error.message));}}};
   const bridge=installCoopIPC({ipcMain:{handle:(_c,fn)=>{request=fn;},on:(_c,fn)=>{send=fn;}},getWindow:()=>win,version:'browser-test'});
   bridges.push(bridge);
   await page.exposeBinding('nativeRequest',(_source,value)=>request({sender:win.webContents},value));
   await page.exposeBinding('nativeSend',(_source,value)=>send({sender:win.webContents},value));
   await page.addInitScript(()=>{
    window.requestAnimationFrame=()=>0;
    window.__coopListeners=[];
    window.coop={request:value=>window.nativeRequest(value),send:value=>void window.nativeSend(value),onEvent:fn=>{window.__coopListeners.push(fn);return()=>{};}};
   });
   await page.route(/\/src\/world\/WorldGenerator\.ts/,async route=>{const r=await route.fetch();await route.fulfill({response:r,body:(await r.text()).replace('nearRadius = 4','nearRadius = 1').replace('farRadius = 5','farRadius = 1')});});
   await page.goto(process.env.GAME_URL||'http://127.0.0.1:5173',{waitUntil:'load'});
   await page.waitForFunction(()=>window.__liminalGame);
   await page.evaluate(()=>{const g=window.__liminalGame;g.postProcessing.render=()=>{};document.querySelector('.coop-lobby').open=true;});
   return page;
  }
  const host=await client(),guest=await client(),port=28000+Math.floor(Math.random()*5000);
  for(const page of [host,guest])await page.locator('[data-port]').fill(String(port));
  await host.locator('[data-create]').evaluate(button=>button.click());
  await host.waitForFunction(()=>window.__liminalGame.coop.role==='host');
  await guest.locator('[data-query]').evaluate(button=>button.click());
  await guest.waitForFunction(()=>document.querySelector('[data-servers] button'));
  await guest.locator('[data-servers] button').evaluate(button=>button.click());
  await guest.waitForFunction(()=>window.__liminalGame.coop.role==='guest');
  const seed=await host.evaluate(()=>window.__liminalGame.world.getSeed());
  await guest.waitForFunction(seed=>window.__liminalGame.world.getSeed()===seed,seed);
  await host.evaluate(()=>{const g=window.__liminalGame;g.player.feetPos.set(.4,.02,5.2);g.player.yaw=.3;g.animate();});
  await guest.waitForFunction(()=>Math.abs(window.__liminalGame.coop.peer()?.x-.4)<.01);
  await guest.evaluate(()=>{const g=window.__liminalGame;g.animate();g.world.throwBook(g.player.camera.position,g.player.camera.getWorldDirection(g.camForward));});
  await host.waitForFunction(()=>window.__liminalGame.world.projectiles.length>0);
  await new Promise(resolve=>setTimeout(resolve,120));
  await host.evaluate(()=>window.__liminalGame.animate());
  await guest.waitForFunction(()=>window.__liminalGame.world.projectiles.length>0);
  const count=await host.evaluate(()=>window.__liminalGame.world.projectiles.length);
  assert.equal(await guest.evaluate(()=>window.__liminalGame.world.projectiles.length),count);
  await host.evaluate(()=>{const g=window.__liminalGame;const event={kind:'disturbance',paper:true,x:1,y:2,z:3,yaw:0};g.world.showDisturbance(event);g.world.onSharedDisturbance(event);});
  await guest.waitForFunction(()=>window.__liminalGame.world.disturbances.length===1);
  for(const page of [host,guest])await page.evaluate(()=>{window.__liminalGame.hasStartedOnce=true;});
  await guest.evaluate(()=>{const g=window.__liminalGame;g.player.onFatalImpact({maxDistanceMeters:0});g.animate();});
  await host.waitForFunction(()=>!window.__liminalGame.coop.peerAlive);
  await host.evaluate(()=>window.__liminalGame.animate());
  await new Promise(resolve=>setTimeout(resolve,1600));
  await host.evaluate(()=>window.__liminalGame.animate());
  await guest.waitForFunction(()=>!window.__liminalGame.isDeadScreen);
  // Both fatal impacts must reset the same world, not two unrelated local cycles.
  await host.evaluate(()=>{const g=window.__liminalGame;g.player.onFatalImpact({maxDistanceMeters:0});g.animate();});
  await guest.evaluate(()=>{const g=window.__liminalGame;g.player.onFatalImpact({maxDistanceMeters:0});g.animate();});
  await host.waitForFunction(()=>!window.__liminalGame.coop.peerAlive);
  await host.evaluate(()=>window.__liminalGame.animate());
  await new Promise(resolve=>setTimeout(resolve,1600));
  await host.evaluate(()=>window.__liminalGame.animate());
  await guest.waitForFunction(()=>!window.__liminalGame.isDeadScreen);
  assert.equal(await host.evaluate(()=>window.__liminalGame.world.getSeed()),await guest.evaluate(()=>window.__liminalGame.world.getSeed()));
  // A personal capture must not reset/teleport the other player or expose a
  // remote avatar in a private realm. Exit must restore ordinary pose sharing.
  const originalSeed=await host.evaluate(()=>window.__liminalGame.world.getSeed());
  await guest.evaluate(()=>{const g=window.__liminalGame;g.visitor.enter();g.coop.localRealm='wax';g.isPaused=true;g.animate();});
  await host.waitForFunction(()=>window.__liminalGame.coop.peerRealm==='wax');
  assert.equal(await host.evaluate(()=>window.__liminalGame.coop.peer()),null);
  assert.equal(await host.evaluate(()=>window.__liminalGame.world.getSeed()),originalSeed);
  await guest.evaluate(()=>{const g=window.__liminalGame;g.visitor.leave();g.coop.localRealm='library';g.coop.nextSend=0;g.animate();});
  await host.waitForFunction(()=>window.__liminalGame.coop.peerRealm==='library');
  assert(await host.evaluate(()=>Boolean(window.__liminalGame.coop.peer())));
  await host.evaluate(()=>window.coop.request({action:'leave'}));
  await guest.waitForFunction(()=>window.__liminalGame.coop.role===null);
  assert.deepEqual(errors,[]);
  console.log('PASS two-renderer TCP co-op: menu hosting/query/join, shared seed, pose, guest throw -> host simulation -> guest snapshot, shared paper event, guest recovery, simultaneous death reset, host loss');
 } finally {for(const bridge of bridges)await bridge.stop();await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
