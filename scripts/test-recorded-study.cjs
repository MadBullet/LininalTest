const assert=require('node:assert/strict'),{chromium}=require('playwright-core'),binary=require('@sparticuz/chromium').default;
(async()=>{const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});try{
const page=await browser.newPage({viewport:{width:1100,height:720}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.goto('http://127.0.0.1:5174/study.html');
await page.locator('[data-cue="page"]').click();await page.waitForFunction(()=>document.getElementById('status').textContent.includes('загружены'));
const audio=await page.evaluate(async()=>{const ctx=new OfflineAudioContext(2,48000*3,48000),result=[];for(const cue of ['book','page','wood']){const data=await (await fetch(`./audio/study/inventory_${cue}.ogg`)).arrayBuffer();const buffer=await ctx.decodeAudioData(data);let peak=0,energy=0;for(const x of buffer.getChannelData(0)){peak=Math.max(peak,Math.abs(x));energy+=x*x;}result.push({cue,duration:buffer.duration,peak,rms:Math.sqrt(energy/buffer.length)});}return result;});
for(const a of audio){assert(a.duration>.05&&a.duration<15);assert(a.peak>.01&&a.peak<=1);}console.log(audio);
await page.addInitScript(()=>window.requestAnimationFrame=()=>0);
await page.goto('http://127.0.0.1:5174/?study=1');await page.waitForFunction(()=>window.__liminalGame,null,{timeout:90000});
const result=await page.evaluate(async()=>{const g=window.__liminalGame;g.isPaused=true;for(const id of ['menu-overlay','death-screen','hud','sector-banner'])document.getElementById(id).classList.add('hidden');g.camera.position.set(0,2,-17);g.camera.lookAt(0,3,-35);g.world.preloadAround(g.camera.position);g.renderer.render(g.scene,g.camera);const {getSpace}=await import('/src/world/SpatialArchitecture.ts');const l=getSpace(0,0,12481);return {volumes:l.volumes.length,jumps:l.links.filter(e=>e.action==='jump').length,neighbor:getSpace(1,0,12481).volumes.length};});
await page.screenshot({path:'.cache/library-study-atrium.png'});assert(result.jumps===6);assert(result.neighbor===0);assert.deepEqual(errors,[]);console.log(result);console.log('PASS: recorded files decode, review button works, isolated study renders');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
