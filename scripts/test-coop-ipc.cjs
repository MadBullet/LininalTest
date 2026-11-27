const assert = require('node:assert/strict');
const {installCoopIPC} = require('../electron/coop-ipc.cjs');
const {createHost} = require('../electron/coop-transport.cjs');
(async () => {
  let handler;
  const events = [];
  const win = {isDestroyed:()=>false, webContents:{send:(_channel, value)=>events.push(value)}};
  const bridge = installCoopIPC({ipcMain:{on:()=>{},handle:(channel, fn)=>{assert.equal(channel,'coop:request');handler=fn;}}, getWindow:()=>win, version:'test'});
  const event = {sender:win.webContents};
  const host = createHost({port:0, version:'test'});
  try {
    const port = await host.listen();
    await assert.rejects(handler({sender:{}}, {action:'query', port}), /Forbidden/);
    for (const port of [0, -1, 65536, '27841', 1.5]) await assert.rejects(handler(event,{action:'query',port}), /порт/);
    await assert.rejects(handler(event, {action:'query',host:'bad/host'}), /адрес/);
    await assert.rejects(handler(event, {action:'arbitrary'}), /Неизвестное/);
    const card = await handler(event,{action:'query',port});
    assert.equal(card.players,1);
    await handler(event,{action:'join',port});
    assert.equal((await handler(event,{action:'query',port})).players,2);
    const message = new Promise(resolve => {
      const timeout = setTimeout(()=>resolve(null),1000);
      win.webContents.send = (_channel,value) => { events.push(value); if(value.type==='message'){clearTimeout(timeout);resolve(value);} };
    });
    host.send({kind:"world",seed:42});
    assert.deepEqual((await message).payload,{kind:"world",seed:42});
    const disconnected = new Promise(resolve => {
      const timeout = setTimeout(()=>resolve(false),1000);
      win.webContents.send = (_channel,value) => { if(value.type==='closed'){clearTimeout(timeout);resolve(true);} };
    });
    await host.close();
    assert.equal(await disconnected,true);
    await handler(event,{action:'leave'});
    await handler(event,{action:'leave'});
    console.log('Co-op IPC: sender/endpoint validation, query, join, host message, host loss, repeated cleanup PASS');
  } finally { await bridge.stop(); await host.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
