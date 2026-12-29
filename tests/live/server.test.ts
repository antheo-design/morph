import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { afterEach, describe, it } from 'node:test';
import { startServer, type LiveServer, type LiveServerOptions } from '../../src/live/server.js';

const open: LiveServer[] = [];
afterEach(async () => {
  for (const server of open.splice(0)) await server.close();
});

async function start(options: Partial<LiveServerOptions> = {}): Promise<LiveServer> {
  const server = await startServer({ page: (route) => (route === '/' || route === '/a b.js' ? { type: 'text/html', body: `page ${route}` } : null), ...options });
  open.push(server);
  return server;
}

/** Asks with any headers, which fetch does not allow. */
function ask(port: number, path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<{ status: number; body: string; upgraded: boolean; headers: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ host: '127.0.0.1', port, path, method, headers, agent: false }, (response) => {
      let body = '';
      response.setEncoding('utf8').on('data', (chunk: string) => (body += chunk)).on('end', () => resolve({ status: response.statusCode ?? 0, body, upgraded: false, headers: response.headers }));
    });
    request.on('upgrade', (response, connection) => {
      connection.destroy();
      resolve({ status: response.statusCode ?? 0, body: '', upgraded: true, headers: response.headers });
    });
    request.on('error', reject).end();
  });
}
const UPGRADE = { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' };

describe('live: server', () => {
  it('gives its pages at the address it says', async () => {
    const server = await start();
    const response = await fetch(server.url);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'page /');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await ask(server.port, server.path('/a%20b.js'))).body, 'page /a b.js');
    assert.equal((await ask(server.port, server.path('/other'))).status, 404);
  });

  it('answers nobody without the key of this run', async () => {
    const [server, other] = [await start(), await start()];
    for (const path of ['/', '/x/', other.path('/'), server.path('/').slice(0, -2)]) {
      const { status, body } = await ask(server.port, path);
      assert.equal(status, 401, path);
      assert.ok(!body.includes(server.path('').slice(1)));
    }
  });

  it('answers no other site, and no name pointed at this machine', async () => {
    const server = await start({ socket: () => ({ message: () => {} }) });
    const path = server.path('/');
    assert.equal((await ask(server.port, path, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await ask(server.port, path, { Origin: 'null' })).status, 403);
    assert.equal((await ask(server.port, path, { Host: `evil.example:${server.port}` })).status, 403);
    assert.equal((await ask(server.port, path, { Origin: `http://127.0.0.1:${server.port}` })).status, 200);
    assert.equal((await ask(server.port, path, { ...UPGRADE, Origin: 'https://evil.example' })).upgraded, false);
    assert.equal((await ask(server.port, '/', UPGRADE)).upgraded, false);
    assert.equal((await ask(server.port, path, { ...UPGRADE, Origin: `http://localhost:${server.port}` })).upgraded, true);
  });

  it('only gives, and only what lies under its own root', async () => {
    const asked: string[] = [];
    const server = await start({ page: (route) => (asked.push(route), null) });
    assert.equal((await ask(server.port, server.path('/'), {}, 'POST')).status, 405);
    for (const path of ['/..%2f..%2fsecret', '/a/..%5cb', '/%00']) assert.equal((await ask(server.port, server.path(path))).status, 400, path);
    assert.equal((await ask(server.port, server.path('/%zz'))).status, 400);
    assert.deepStrictEqual(asked, []);
  });

  it('a page that throws is said, and the server goes on', async () => {
    const server = await start({ page: (route) => { if (route === '/bad') throw new Error('It could not be made.'); return { type: 'text/plain', body: 'ok' }; } });
    assert.deepStrictEqual(await ask(server.port, server.path('/bad')).then(({ status, body }) => [status, body]), [500, 'It could not be made.']);
    assert.equal((await ask(server.port, server.path('/'))).body, 'ok');
  });

  it('counts its windows, and closing it closes them', { skip: typeof WebSocket === 'undefined' ? 'this Node has no WebSocket client' : false }, async () => {
    const routes: string[] = [];
    const server = await startServer({ page: () => null, socket: (route) => (route === '/link' ? { message: (text, socket) => socket.send(text) } : null), joined: (_, route) => void routes.push(route), maxSockets: 1 });
    const address = `ws://127.0.0.1:${server.port}${server.path('/link')}`;
    const first = new WebSocket(address);
    await new Promise((resolve) => first.addEventListener('open', resolve));
    const second = new WebSocket(address);
    await new Promise((resolve) => second.addEventListener('error', resolve));
    assert.deepStrictEqual(routes, ['/link']);
    const gone = new Promise<number>((resolve) => first.addEventListener('close', (event) => resolve(event.code)));
    await server.close();
    assert.equal(await gone, 1001);
  });
});
