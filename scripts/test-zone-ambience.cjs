const assert=require('node:assert/strict');
const {buildSync}=require('esbuild');
const vm=require('node:vm');
const moduleObject={exports:{}};
vm.runInNewContext(buildSync({entryPoints:['src/audio/ZoneAmbience.ts'],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text,{module:moduleObject,exports:moduleObject.exports});
const {ZONE_AMBIENCE,synthesizeAmbience,ZoneAmbience}=moduleObject.exports;
const signals=[];
for(const [zone,profile]of Object.entries(ZONE_AMBIENCE)){
 const signal=synthesizeAmbience(profile,12000,47.3,7321);
 let energy=0,peak=0,difference=0;
 for(let i=0;i<signal.length;i++){assert(Number.isFinite(signal[i]));energy+=signal[i]**2;peak=Math.max(peak,Math.abs(signal[i]));if(i)difference+=(signal[i]-signal[i-1])**2;}
 const rms=Math.sqrt(energy/signal.length);
 assert(rms>.0001&&rms<.012,`${zone}: quiet sparse RMS ${rms}`);
 let silent=0;for(let i=0;i<signal.length;i+=1200){let e=0;for(let j=i;j<Math.min(i+1200,signal.length);j++)e+=signal[j]**2;if(e/1200<1e-10)silent++;}
 assert(silent/(signal.length/1200)>.35,zone+': at least 35% genuine quiet intervals');
 assert(peak<.98,`${zone}: no hard clipping`);
 assert(Math.abs(signal[0]-signal.at(-1))<.6,`${zone}: loop seam`);
 console.log(zone,JSON.stringify({rms:+rms.toFixed(4),peak:+peak.toFixed(3),brightness:+(difference/energy).toFixed(3)}));
 signals.push({zone,signal,energy});
}
for(let a=0;a<signals.length;a++)for(let b=a+1;b<signals.length;b++){
 let dot=0;for(let i=0;i<signals[a].signal.length;i++)dot+=signals[a].signal[i]*signals[b].signal[i];
 const correlation=Math.abs(dot/Math.sqrt(signals[a].energy*signals[b].energy));
 assert(correlation<.97,`Near-identical sources: ${signals[a].zone}/${signals[b].zone}: ${correlation}`);
}
const params=[];
const param=()=>({value:0,calls:0,setTargetAtTime(value){this.calls++;assert(Number.isFinite(value));this.value=value;}});
const node=()=>({connect(){return this;},gain:param(),start(){},disconnect(){}});
const ctx={sampleRate:2000,currentTime:10,createGain(){const n=node();params.push(n);return n;},createBufferSource:node,createConvolver:node,createBuffer(channels,length,rate){const data=Array.from({length:channels},()=>new Float32Array(length));return {duration:length/rate,copyToChannel(v,c){data[c].set(v);},getChannelData(c){return data[c];}};}};
const ambience=new ZoneAmbience(ctx,{},node(),node());
ambience.update('entrance_amber','paper_bindery',0,0,0);
assert.equal(params.filter((n,i)=>i%2===0&&n.gain.value>0).length,1);
ambience.update('entrance_amber','paper_bindery',.5,1,1);
assert.equal(params.filter((n,i)=>i%2===0&&n.gain.value>0).length,2);
ambience.update('paper_bindery','paper_bindery',1,0,0);
assert.equal(params.filter((n,i)=>i%2===0&&n.gain.value>0).length,1);
console.log('PASS: 12 source textures, quiet episodes and silent intervals, pairwise signal diversity and independent-room crossfades. Listening review still required.');

const events=()=>params.reduce((n,p)=>n+p.gain.calls,0);
const beforeEvents=events();for(let i=0;i<200;i++)ambience.update('paper_bindery','paper_bindery',1,0,0);
assert.equal(events(),beforeEvents,'identical frames must not append AudioParam events');
ctx.currentTime+=9;ambience.update('paper_bindery','paper_bindery',1,0,0);
assert.equal([...ambience.voices.values()].filter(v=>v.connected).length,1,'only the current room remains connected after tails decay');
console.log('PASS: inactive room graphs disconnected; stationary frames add no duplicate parameter events');
