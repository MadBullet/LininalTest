import { RecordedStudy, type StudyCue } from './audio/RecordedStudy';
let context:AudioContext|null=null,study:RecordedStudy|null=null,loading:Promise<void>|null=null;
const status=document.getElementById('status')!;
for(const button of document.querySelectorAll<HTMLButtonElement>('[data-cue]'))button.addEventListener('click',async()=>{
 try{
  if(!context){context=new AudioContext({latencyHint:'playback',sampleRate:48000});
   const output=context.createMediaStreamDestination(),player=new Audio();player.srcObject=output.stream;
   document.body.appendChild(player);await player.play();
   const gain=context.createGain();gain.gain.value=.65;gain.connect(output);
   study=new RecordedStudy(context,gain);loading=study.load();
  }
  await context.resume();await loading;
  if(study!.error)throw new Error(study!.error);
  const mode=(document.getElementById('position') as HTMLSelectElement).value;
  study!.setListener({x:0,y:1.6,z:0},0);
  study!.play(button.dataset.cue as StudyCue,mode==='near'?{x:-1.4,y:1.6,z:-1}:{x:5,y:1.6,z:-4},mode==='behind');
  status.textContent=`${button.textContent} · ${mode==='near'?'рядом':mode==='far'?'вдали':'приглушение за стеллажом'}. Три исходника загружены без синтезированного шумового фона.`;
 }catch(e){status.textContent=`Не удалось воспроизвести: ${String(e)}`;}
});
