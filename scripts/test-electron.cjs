const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {EventEmitter} = require('node:events');
async function test() {
  const app = new EventEmitter(), ipcMain = new EventEmitter(), logs=[];
  Object.assign(app,{whenReady:()=>Promise.resolve(),getPath:()=>'/diagnostics',getVersion:()=> '0.0.4.1',quit(){}});
  const windows=[];
  class BrowserWindow extends EventEmitter {
    constructor(options){super();this.options=options;this.webContents=new EventEmitter();windows.push(this);}
    loadFile(file){assert(file.endsWith('dist/index.html'));}
    isDestroyed(){return false;}
    reload(){this.reloaded=true;}
    close(){this.closed=true;}
    static getAllWindows(){return windows;}
  }
  const electron={app,BrowserWindow,ipcMain,dialog:{showMessageBox:async()=>({response:0})}};
  vm.runInNewContext(fs.readFileSync('electron/main.cjs','utf8'),{
    require(id){if(id==='electron')return electron;if(id==='fs')return {existsSync:()=>false,appendFileSync:(file,line)=>logs.push(line)};return require(id);},
    __dirname:require('node:path').resolve('electron'),console,process,
  });
  await Promise.resolve();
  assert.equal(windows.length,1);
  const win=windows[0];
  assert.equal(win.options.webPreferences.nodeIntegration,false);
  assert.equal(win.options.webPreferences.contextIsolation,true);
  assert(win.options.webPreferences.preload.endsWith('preload.cjs'));
  win.webContents.emit('render-process-gone',{}, {reason:'oom',exitCode:-1});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(win.reloaded,true,'renderer crash must offer recovery without exiting app');
  app.emit('child-process-gone',{}, {type:'GPU',reason:'crashed'});
  ipcMain.emit('game-diagnostic',{sender:win.webContents},'test error');
  const count=logs.length;
  ipcMain.emit('game-diagnostic',{sender:{}},'unauthorized');
  assert.equal(logs.length,count);
  assert(logs.some(l=>l.includes('render-process-gone')&&l.includes('oom')));
  assert(logs.some(l=>l.includes('child-process-gone')&&l.includes('GPU')));
  assert(logs.some(l=>l.includes('test error')));
  console.log('PASS: Electron renderer recovery, crash logging and diagnostic IPC validation (mocked Electron)');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
