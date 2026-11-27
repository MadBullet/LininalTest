// End-to-end audio startup through the REAL Play button and SoundEngine output.
const assert=require('node:assert/strict'),{chromium}=require('playwright-core'),bin=require('@sparticuz/chromium').default;
(async()=>{const browser=await chromium.launch({executablePath:await bin.executablePath(),args:bin.args,headless:true});try{
 const page=await browser.newPage({viewport:{width:679,height:879}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>window.requestAnimationFrame=()=>0);
 await page.route(/\/src\/world\/WorldGenerator\.ts/,async route=>{const r=await route.fetch();await route.fulfill({response:r,body:(await r.text()).replace('nearRadius = 4','nearRadius = 1').replace('farRadius = 5','farRadius = 1')});});
 await page.goto(process.env.GAME_URL||'http://127.0.0.1:5174',{waitUntil:'load',timeout:90000});await page.waitForFunction(()=>window.__liminalGame,null,{polling:100,timeout:90000});
 const fits=await page.evaluate(()=>{const p=document.querySelector('.menu-panel');return p.scrollWidth<=p.clientWidth+1&&document.documentElement.scrollWidth<=window.innerWidth;});assert(fits,'menu must not overflow horizontally');
 await page.locator('#btn-play').click();
 await page.evaluate(()=>{const g=window.__liminalGame;g.postProcessing.render=()=>{};g.animate();g.updateZoneAtmosphereAndAudio(.05);});
 await page.waitForFunction(()=>{const h=window.__liminalGame.sound.getOutputHealth();return h.state==='running'&&h.rms>.001;},null,{polling:100,timeout:15000});
 const sustained=await page.evaluate(async()=>{const g=window.__liminalGame,result=[];for(let i=0;i<200;i++){g.animate();await new Promise(r=>setTimeout(r,50));if(i%20===19)result.push(g.sound.getOutputHealth());}return result;});
 console.log('SUSTAINED',sustained);assert(sustained.every(h=>h.state==='running'&&h.rms>.0001&&h.route==='media'&&!h.mediaPaused));assert(sustained.at(-1).mediaTime>sustained[0].mediaTime+5);
 console.log('OUTPUT',await page.evaluate(()=>window.__liminalGame.sound.getOutputHealth()));
 // Mute actual master, then unmute and verify the signal returns at the output.
 await page.evaluate(()=>window.__liminalGame.sound.setVolume(0));
 await page.waitForFunction(()=>window.__liminalGame.sound.getOutputHealth().rms<.0001,null,{polling:100,timeout:5000});
 await page.evaluate(()=>window.__liminalGame.sound.setVolume(.82));
 await page.waitForFunction(()=>window.__liminalGame.sound.getOutputHealth().rms>.001,null,{polling:100,timeout:5000});
 await page.evaluate(()=>window.__liminalGame.sound.ctx.suspend());
 await page.evaluate(()=>{const g=window.__liminalGame;g.pauseGame();});
 await page.locator('#btn-play').click();
 await page.waitForFunction(()=>window.__liminalGame.sound.getOutputHealth().state==='running',null,{polling:100,timeout:5000});
 await page.evaluate(async()=>{const g=window.__liminalGame;await g.sound.ctx.close();g.pauseGame();});
 await page.locator('#btn-play').click();
 await page.evaluate(()=>window.__liminalGame.updateZoneAtmosphereAndAudio(.05));
 await page.waitForFunction(()=>window.__liminalGame.sound.getOutputHealth().state==='running'&&window.__liminalGame.sound.getOutputHealth().rms>.001,null,{polling:100,timeout:10000});
 for(const effect of ['playBookThrow','playFlashlight','playJump'])await page.evaluate(effect=>{const s=window.__liminalGame.sound;if(effect==='playJump')s[effect]('wood');else s[effect](true);},effect);
 assert.deepEqual(errors,[]);console.log('PASS: actual Play -> SoundEngine -> compressor -> output meter; master mute/unmute; suspend/Play recovery; effect scheduling. Hardware listening remains manual.');
 }finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
