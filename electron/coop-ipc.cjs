'use strict';
const {validMessage} = require('./coop-messages.cjs');
const {createHost, connectGuest, queryServer, DEFAULT_PORT} = require('./coop-transport.cjs');
function installCoopIPC({ipcMain, getWindow, version}) {
  let connection = null;
  let busy = false;
  let role = null;
  let epoch = 0;
  let incomingWindow = 0, incomingCount = 0;
  let outgoingWindow = 0, outgoingCount = 0;
  const limited = incoming => {
    const now = Date.now();
    if (incoming) {
      if (now - incomingWindow >= 1000) { incomingWindow = now; incomingCount = 0; }
      return ++incomingCount > 60;
    }
    if (now - outgoingWindow >= 1000) { outgoingWindow = now; outgoingCount = 0; }
    return ++outgoingCount > 60;
  };
  const receive = (payload, fromHost) => {
    if (!limited(true) && validMessage(payload, fromHost)) notify({type:'message', payload});
  };
  const notify = value => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send('coop:event', value);
  };
  const stop = async () => { epoch++; const old = connection; connection = null; role = null; if (old) await old.close(); };
  const endpoint = value => {
    const port = value?.port ?? DEFAULT_PORT;
    const host = value?.host ?? '127.0.0.1';
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Некорректный порт');
    if (typeof host !== 'string' || !/^[a-zA-Z0-9.:[\]-]{1,253}$/.test(host)) throw new Error('Некорректный адрес');
    return {host, port};
  };
  ipcMain.handle('coop:request', async (event, request) => {
    const win = getWindow();
    if (!win || event.sender !== win.webContents || !request || typeof request !== 'object') throw new Error('Forbidden');
    if (busy) throw new Error('Дождитесь завершения предыдущего действия');
    busy = true;
    try {
      switch (request.action) {
        case 'query': return await queryServer(endpoint(request));
        case 'host': {
          const {port} = endpoint(request);
          await stop();
          const token = epoch;
          const host = createHost({port, name:typeof request.name === 'string' ? request.name.slice(0,64) : 'Библиотека', version,
            onGuest: connected => notify({type:'guest', connected}),
            onMessage: payload => receive(payload, false)});
          try { await host.listen(); } catch (error) { await host.close(); throw error; }
          if (token !== epoch) { await host.close(); throw new Error('Сеанс отменён'); }
          connection = host; role = 'host';
          return {port};
        }
        case 'join': {
          await stop();
          const token = epoch;
          const guest = await connectGuest({...endpoint(request), version,
            onClose: () => { if(token === epoch) { connection = null; role = null; notify({type:'closed'}); } },
            onMessage: payload => receive(payload, true)});
          if(token !== epoch) { guest.close(); throw new Error('Сеанс отменён'); }
          connection = guest; role = 'guest';
          return {session:connection.session};
        }
        case 'leave': await stop(); return null;
        default: throw new Error('Неизвестное сетевое действие');
      }
    } finally { busy = false; }
  });
  ipcMain.on('coop:send', (event, payload) => {
    const win = getWindow();
    if (!win || event.sender !== win.webContents || !connection || limited(false)) return;
    if (validMessage(payload, role === 'host')) connection.send(payload);
  });
  return {stop};
}
module.exports = {installCoopIPC};
