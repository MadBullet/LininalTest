// Requires the optional Playwright/Chromium tooling used by the browser tests.
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const binary=require('@sparticuz/chromium').default;
(async()=>{
 const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
 try{
  const page=await browser.newPage();
  await page.route('**/audio-review',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Audio regression</title>'}));
  await page.goto((process.env.GAME_URL||'http://127.0.0.1:5174')+'/audio-review');
  const results=await page.evaluate(async()=>{
   const {ZoneAmbience,ZONE_AMBIENCE}=await import('/src/audio/ZoneAmbience.ts');
   const results=[];
   for(const zone of Object.keys(ZONE_AMBIENCE)){
    const ctx=new OfflineAudioContext(2,600000,12000);
    const ambience=new ZoneAmbience(ctx,ctx.createBuffer(1,1,12000),ctx.destination,ctx.createGain());
    ambience.update(zone,zone,0,0,0,0.5);
    const audio=await ctx.startRendering();
    let energy=0,peak=0,stereo=0;
    const left=audio.getChannelData(0),right=audio.getChannelData(1);
    for(let i=12000;i<left.length;i++){energy+=left[i]**2;peak=Math.max(peak,Math.abs(left[i]));stereo+=(left[i]-right[i])**2;}
    results.push({zone,rms:Math.sqrt(energy/(left.length-12000)),peak,stereo});
   }
   return results;
  });
  for(const result of results){console.log('AUDIO',JSON.stringify(result));assert(result.rms>.0001&&result.rms<.015);assert(result.peak<1);assert(result.stereo>.001);}
  console.log('PASS: all 12 rooms produce quiet finite stereo episodes in actual Web Audio, without output clipping. Not a substitute for listening.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
