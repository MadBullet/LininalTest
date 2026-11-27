const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {EventEmitter} = require('node:events');
async function test() {
  const app = new EventEmitter(), ipcMain = new EventEmitter(), logs=[];
  ipcMain.handle = () => {};
  Object.assign(app,{whenReady:()=>Promise.resolve(),getPath:()=>'/diagnostics',getVersion:()=> '0.0.4.1',quit(){}});
  const windows=[]; let applicationMenu = undefined;
  class BrowserWindow extends EventEmitter {
    constructor(options){super();this.options=options;this.webContents=new EventEmitter();this.webContents.setIgnoreMenuShortcuts = value => { this.ignoringMenu = value; };windows.push(this);}
    removeMenu(){this.menuRemoved=true;}
    loadFile(file){assert(file.endsWith('dist/index.html'));}
    isDestroyed(){return false;}
    reload(){this.reloaded=true;}
    close(){this.closed=true;}
    static getAllWindows(){return windows;}
  }
  const electron={app,BrowserWindow,ipcMain,Menu:{setApplicationMenu(menu){applicationMenu=menu;}},dialog:{showMessageBox:async()=>({response:0})}};
  vm.runInNewContext(fs.readFileSync('electron/main.cjs','utf8'),{
    require(id){if(id==='electron')return electron;if(id==='./coop-ipc.cjs')return require('../electron/coop-ipc.cjs');if(id==='fs')return {existsSync:()=>false,appendFileSync:(file,line)=>logs.push(line)};return require(id);},
    __dirname:require('node:path').resolve('electron'),console,process,
  });
  await Promise.resolve();
  assert.equal(windows.length,1);
  const win=windows[0];
  assert.equal(applicationMenu,null,'default Close accelerator must be removed');
  assert.equal(win.menuRemoved,true);
  for (const input of [
    {type:'keyDown',key:'w',code:'KeyW',control:true},
    {type:'keyDown',key:'ц',code:'KeyW',control:true},
    {type:'keyDown',key:'W',control:true,isAutoRepeat:true},
    {type:'keyDown',key:'w',meta:true},
  ]) {
    win.webContents.emit('before-input-event',{preventDefault(){assert.fail('W must reach gameplay');}},input);
    assert.equal(win.ignoringMenu,true,'Ctrl+W must not execute the menu Close action');
    assert.notEqual(win.closed,true);
  }
  for(const input of [{key:'w',code:'KeyW'},{key:'F4',code:'F4',alt:true},{type:'keyUp',key:'Control'}]) {
    win.webContents.emit('before-input-event',{preventDefault(){assert.fail('normal input blocked');}},input);
    assert.equal(win.ignoringMenu,false,'ordinary keys and Alt+F4 must not be intercepted');
  }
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
  console.log('PASS: Ctrl+W menu guard (W forwarded, RU/EN, repeat), normal close shortcuts unblocked; Electron renderer recovery, crash logging and diagnostic IPC validation (mocked Electron)');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
