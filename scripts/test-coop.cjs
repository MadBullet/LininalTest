const assert = require('node:assert/strict');
const net = require('node:net');
const {createHost, queryServer, connectGuest, frame, readFrames, PROTOCOL} = require('../electron/coop-transport.cjs');
function join(port, version = 'test') {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({host:'127.0.0.1', port});
    socket.on('error', reject);
    socket.on('connect', () => frame(socket, {type:'join', protocol:PROTOCOL, version}));
    readFrames(socket, message => resolve({socket, message}));
  });
}
(async () => {
  const received = [];
  const host = createHost({port:0, version:'test', onMessage: m => received.push(m)});
  const clients = [];
  try {
    const port = await host.listen();
    assert.equal((await queryServer({port})).players, 1);
    const mismatch = await join(port, 'other'); clients.push(mismatch.socket);
    assert.equal(mismatch.message.reason, 'version');
    const first = await join(port); clients.push(first.socket);
    assert.equal(first.message.type, 'welcome');
    assert.equal((await queryServer({port})).players, 2);
    const second = await join(port); clients.push(second.socket);
    assert.equal(second.message.reason, 'full');
    frame(first.socket, {type:'game', payload:{x:3}});
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual(received, [{x:3}]);
    // Malformed and oversized unauthenticated frames must not kill the host.
    for (const input of ['{invalid}\n', 'x'.repeat(65537)]) {
      const socket = net.createConnection({host:'127.0.0.1', port}); clients.push(socket);
      socket.on('error', () => {});
      await new Promise(resolve => socket.once('connect', resolve));
      socket.write(input);
      await new Promise(resolve => socket.once('close', resolve));
    }
    assert.equal((await queryServer({port})).capacity, 2);
    first.socket.destroy();
    await new Promise(resolve => setTimeout(resolve, 30));
    let delivered;
    const delivery = new Promise(resolve => { delivered = resolve; });
    const client = await connectGuest({port, version:'test', onMessage:delivered});
    host.send({seed:12345});
    const reply = await Promise.race([delivery, new Promise((_, reject) => setTimeout(() => reject(new Error('delivery timeout')), 1000))]);
    assert.deepEqual(reply,{seed:12345});
    client.send({x:4});
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual(received.at(-1),{x:4});
    client.close();
    console.log('Co-op transport: discovery, version gate, two-player limit, delivery, malformed/oversized frames PASS');
  } finally {
    clients.forEach(socket => socket.destroy());
    await host.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
