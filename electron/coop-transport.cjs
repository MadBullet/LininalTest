'use strict';
// Native TCP transport; deliberately independent of Electron for integration tests.
const net = require('node:net');
const crypto = require('node:crypto');
const PROTOCOL = 1;
const DEFAULT_PORT = 27841;
const MAX_FRAME = 64 * 1024;
function frame(socket, message) {
  const data = JSON.stringify(message) + '\n';
  if (Buffer.byteLength(data) > MAX_FRAME) throw new Error('frame-too-large');
  if (!socket.destroyed) {
    if (socket.writableLength > MAX_FRAME * 4) return socket.destroy();
    socket.write(data);
  }
}
function readFrames(socket, receive) {
  let buffer = '';
  socket.setEncoding('utf8');
  socket.on('data', data => {
    buffer += data;
    let end;
    while ((end = buffer.indexOf('\n')) !== -1) {
      if (Buffer.byteLength(buffer.slice(0, end)) > MAX_FRAME) return socket.destroy();
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      try { receive(JSON.parse(line)); } catch { socket.destroy(); return; }
    }
    if (Buffer.byteLength(buffer) > MAX_FRAME) socket.destroy();
  });
}
function createHost({ port = DEFAULT_PORT, name = 'Библиотека', version = 'development', onMessage = () => {}, onGuest = () => {} } = {}) {
  const session = crypto.randomUUID();
  const sockets = new Set();
  let guest = null;
  const server = net.createServer(socket => {
    if (sockets.size >= 8) { socket.destroy(); return; }
    sockets.add(socket);
    socket.setNoDelay(true);
    const timer = setTimeout(() => socket.destroy(), 3000);
    let joined = false;
    socket.on('error', () => {});
    socket.on('close', () => {
      clearTimeout(timer); sockets.delete(socket);
      if (guest === socket) { guest = null; onGuest(false); }
    });
    readFrames(socket, message => {
      if (!message || typeof message !== 'object') return socket.destroy();
      if (!joined) {
        if (message.protocol !== PROTOCOL) {
          frame(socket, { type: 'error', reason: 'protocol' }); return socket.end();
        }
        if (message.type === 'query') {
          frame(socket, { type: 'server', protocol: PROTOCOL, session, name: String(name).slice(0, 64), version, players: guest ? 2 : 1, capacity: 2 });
          return socket.end();
        }
        if (message.type !== 'join') return socket.destroy();
        if (message.version !== version) {
          frame(socket, { type: 'error', reason: 'version' }); return socket.end();
        }
        if (guest) { frame(socket, { type: 'error', reason: 'full' }); return socket.end(); }
        clearTimeout(timer); guest = socket; joined = true;
        socket.setTimeout(10000,()=>socket.destroy());
        frame(socket, { type: 'welcome', protocol: PROTOCOL, session, player: 1 });
        onGuest(true); return;
      }
      if(message.type==='ping') {frame(socket,{type:'pong'});return;}
      // A bounded envelope only: game-specific validation belongs to the authority.
      if (message.type === 'game') onMessage(message.payload);
    });
  });
  return {
    listen: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '0.0.0.0', () => { server.removeListener('error', reject); resolve(server.address().port); });
    }),
    send(payload) { if (guest) frame(guest, { type: 'game', payload }); },
    close: () => new Promise(resolve => { for (const socket of sockets) socket.destroy(); server.close(resolve); }),
  };
}
function queryServer({ host = '127.0.0.1', port = DEFAULT_PORT, timeout = 1500 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (error, value) => {
      if (settled) return; settled = true; socket.destroy();
      if (error) reject(error); else resolve(value);
    };
    socket.setTimeout(timeout, () => finish(new Error('timeout')));
    socket.on('error', error => finish(error));
    socket.on('close', () => finish(new Error('closed')));
    socket.on('connect', () => frame(socket, { type: 'query', protocol: PROTOCOL }));
    readFrames(socket, message => {
      if (message?.type !== 'server' || message.protocol !== PROTOCOL) return finish(new Error('protocol'));
      finish(null, { ...message, host, port });
    });
  });
}
function connectGuest({ host = '127.0.0.1', port = DEFAULT_PORT, version = 'development', onMessage = () => {}, onClose = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({host, port});
    let ready = false;
    let heartbeat;
    const timer = setTimeout(() => { reject(new Error('timeout')); socket.destroy(); }, 3000);
    socket.setNoDelay(true);
    socket.on('error', error => { if (!ready) reject(error); });
    socket.on('close', () => {
      clearTimeout(timer);clearInterval(heartbeat);
      if (ready) onClose(); else reject(new Error('closed'));
    });
    socket.on('connect', () => frame(socket, {type:'join', protocol:PROTOCOL, version}));
    readFrames(socket, message => {
      if (!ready) {
        if (message?.type !== 'welcome' || message.protocol !== PROTOCOL) {
          clearTimeout(timer); reject(new Error(message?.reason || 'protocol')); socket.destroy(); return;
        }
        clearTimeout(timer); ready = true;
        socket.setTimeout(10000,()=>socket.destroy());
        heartbeat=setInterval(()=>frame(socket,{type:'ping'}),1000);heartbeat.unref?.();
        resolve({session:message.session, send: payload => frame(socket, {type:'game', payload}), close: () => socket.destroy()});
      } else if (message?.type === 'game') onMessage(message.payload);
    });
  });
}
module.exports = { PROTOCOL, DEFAULT_PORT, createHost, queryServer, connectGuest, readFrames, frame };
