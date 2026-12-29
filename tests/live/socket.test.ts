import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo, type Socket as Connection } from 'node:net';
import { afterEach, describe, it } from 'node:test';
import { acceptSocket, refusal, refuse, type Socket, type SocketOptions } from '../../src/live/socket.js';

/**
 * The other side of these tests is written by hand, byte by byte from RFC 6455, so that a mistake in our reading of the
 * standard cannot cancel out on both sides. One test at the end speaks to Node's own client.
 */
const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

interface Seen { messages: string[]; closed: number[]; sockets: Socket[] }

async function serve(options: Partial<SocketOptions> = {}): Promise<{ port: number; seen: Seen }> {
  const seen: Seen = { messages: [], closed: [], sockets: [] };
  const server = createServer();
  server.on('upgrade', (request, connection, head) => {
    const wrong = refusal(request);
    if (wrong) return refuse(connection, wrong.status, wrong.why);
    seen.sockets.push(acceptSocket(request, connection, head, { message: (text) => void seen.messages.push(text), closed: (code) => void seen.closed.push(code), ...options }));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: (server.address() as AddressInfo).port, seen };
}

class Peer {
  private bytes = Buffer.alloc(0);
  private wake: (() => void)[] = [];
  ended = false;
  constructor(readonly connection: Connection) {
    connection.on('data', (chunk: Buffer) => {
      this.bytes = Buffer.concat([this.bytes, chunk]);
      this.wake.splice(0).forEach((go) => go());
    });
    connection.on('close', () => {
      this.ended = true;
      this.wake.splice(0).forEach((go) => go());
    });
    connection.on('error', () => {});
  }
  async take(n: number): Promise<Buffer> {
    while (this.bytes.length < n) {
      if (this.ended) throw new Error(`closed with ${this.bytes.length} of ${n} bytes`);
      await new Promise<void>((resolve) => this.wake.push(resolve));
    }
    const taken = this.bytes.subarray(0, n);
    this.bytes = this.bytes.subarray(n);
    return Buffer.from(taken);
  }
  async head(): Promise<string> {
    let head = '';
    while (!head.endsWith('\r\n\r\n')) head += (await this.take(1)).toString('latin1');
    return head;
  }
  async frame(): Promise<{ first: number; payload: Buffer }> {
    const [first, second] = [...(await this.take(2))] as [number, number];
    assert.equal(second & 128, 0, 'a server does not mask');
    const length = second < 126 ? second : second === 126 ? (await this.take(2)).readUInt16BE(0) : Number((await this.take(8)).readBigUInt64BE(0));
    return { first, payload: await this.take(length) };
  }
  async over(): Promise<void> {
    while (!this.ended) await new Promise<void>((resolve) => this.wake.push(resolve));
  }
}

const KEY = 'dGhlIHNhbXBsZSBub25jZQ==';
const request = (port: number, changes: Record<string, string | null> = {}, method = 'GET'): string => {
  const headers: Record<string, string | null> = { Host: `127.0.0.1:${port}`, Upgrade: 'websocket', Connection: 'keep-alive, Upgrade', 'Sec-WebSocket-Key': KEY, 'Sec-WebSocket-Version': '13', ...changes };
  return `${method} / HTTP/1.1\r\n${Object.entries(headers).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`;
};

async function join(port: number, behind: Buffer = Buffer.alloc(0)): Promise<Peer> {
  const connection = connect(port, '127.0.0.1');
  await new Promise<void>((resolve) => connection.once('connect', resolve));
  const peer = new Peer(connection);
  connection.write(Buffer.concat([Buffer.from(request(port)), behind]));
  assert.match(await peer.head(), /^HTTP\/1\.1 101 /);
  return peer;
}

/** A frame as a client writes it: masked, with the length in the shortest form unless `long` asks for another. */
function frame(first: number, payload: Buffer | string, { mask = randomBytes(4), long = 0 }: { mask?: Buffer; long?: 0 | 126 | 127 } = {}): Buffer {
  const body = Buffer.from(payload as string);
  const form = long || (body.length < 126 ? 0 : body.length < 65536 ? 126 : 127);
  const size = Buffer.alloc(form === 0 ? 0 : form === 126 ? 2 : 8);
  if (form === 126) size.writeUInt16BE(body.length);
  if (form === 127) size.writeBigUInt64BE(BigInt(body.length));
  return Buffer.concat([Buffer.from([first, 128 | (form || body.length)]), size, mask, Buffer.from(body.map((b, i) => b ^ (mask[i % 4] as number)))]);
}

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (done()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail('it did not happen in two seconds');
}

describe('live: WebSocket', () => {
  it('answers the example of the standard with its answer', async () => {
    const { port } = await serve();
    const connection = connect(port, '127.0.0.1');
    const peer = new Peer(connection);
    connection.write(request(port));
    assert.match(await peer.head(), /Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=\r\n/);
    connection.destroy();
  });

  it('refuses a request that is not one', async () => {
    const { port, seen } = await serve();
    for (const [changes, status] of [
      [{ 'Sec-WebSocket-Version': '8' }, 426],
      [{ 'Sec-WebSocket-Key': 'short' }, 400],
      [{ 'Sec-WebSocket-Key': null }, 400],
      [{ Upgrade: 'h2c' }, 400],
    ] as [Record<string, string | null>, number][]) {
      const connection = connect(port, '127.0.0.1');
      const peer = new Peer(connection);
      connection.write(request(port, changes));
      assert.match(await peer.head(), new RegExp(`^HTTP/1\\.1 ${status} `));
    }
    assert.equal(seen.sockets.length, 0);
  });

  it('messages of every length, both ways, in any pieces', async () => {
    const { port, seen } = await serve();
    const peer = await join(port);
    const texts = [0, 1, 125, 126, 65535, 65536, 200_000].map((n) => 'ä€😀x'.repeat(n).slice(0, n));
    const all = Buffer.concat(texts.map((text) => frame(0x81, text)));
    for (let at = 0, step = 1; at < all.length; at += step, step = (step * 7) % 9001 || 1) {
      peer.connection.write(all.subarray(at, at + step));
      if (at < 500) await new Promise((resolve) => setImmediate(resolve));
    }
    await until(() => seen.messages.length === texts.length);
    assert.deepStrictEqual(seen.messages, texts.map((t) => Buffer.from(t).toString()));
    for (const text of texts) {
      seen.sockets[0]?.send(text);
      const got = await peer.frame();
      assert.equal(got.first, 0x81);
      assert.equal(got.payload.toString(), Buffer.from(text).toString());
    }
    peer.connection.destroy();
  });

  it('a message that came right behind the request is not lost', async () => {
    const { port, seen } = await serve();
    const peer = await join(port, frame(0x81, 'early'));
    await until(() => seen.messages.length === 1);
    assert.deepStrictEqual(seen.messages, ['early']);
    peer.connection.destroy();
  });

  it('a message in parts, with a ping between them', async () => {
    const { port, seen } = await serve();
    const peer = await join(port);
    const euro = Buffer.from('€');
    // the sign is cut in the middle: a part need not be whole text
    peer.connection.write(Buffer.concat([frame(0x01, euro.subarray(0, 1)), frame(0x89, 'still there?'), frame(0x00, euro.subarray(1)), frame(0x80, '!')]));
    const pong = await peer.frame();
    assert.deepStrictEqual([pong.first, pong.payload.toString()], [0x8a, 'still there?']);
    await until(() => seen.messages.length === 1);
    assert.deepStrictEqual(seen.messages, ['€!']);
    peer.connection.destroy();
  });

  it('closes with the code the standard has for each thing that is wrong, and reads nothing after it', async () => {
    const cases: [string, Buffer, number][] = [
      ['not masked', Buffer.from([0x81, 1, 65]), 1002],
      ['an extension nobody agreed on', frame(0xc1, 'x'), 1002],
      ['a kind that does not exist', frame(0x83, 'x'), 1002],
      ['a ping in parts', frame(0x09, 'x'), 1002],
      ['a long ping', frame(0x89, 'x'.repeat(126)), 1002],
      ['a next part of nothing', frame(0x80, 'x'), 1002],
      ['a new message inside another', Buffer.concat([frame(0x01, 'x'), frame(0x81, 'y')]), 1002],
      ['bytes', frame(0x82, 'x'), 1003],
      ['text that is not UTF-8', frame(0x81, Buffer.from([0xc3, 0x28])), 1007],
      ['too long', frame(0x81, 'x'.repeat(1001)), 1009],
      ['too long in parts', Buffer.concat([frame(0x01, 'x'.repeat(600)), frame(0x80, 'x'.repeat(600))]), 1009],
      ['a goodbye cut short', frame(0x88, Buffer.from([3])), 1002],
      ['a goodbye with a code nobody may send', frame(0x88, Buffer.from([1006 >> 8, 1006 & 255])), 1002],
    ];
    for (const [what, bytes, code] of cases) {
      const { port, seen } = await serve({ maxMessage: 1000 });
      const peer = await join(port);
      peer.connection.write(Buffer.concat([bytes, frame(0x81, 'after')]));
      const goodbye = await peer.frame();
      assert.equal(goodbye.first, 0x88, what);
      assert.equal(goodbye.payload.readUInt16BE(0), code, what);
      peer.connection.end();
      await until(() => seen.closed.length === 1);
      assert.deepStrictEqual(seen.closed, [code], what);
      assert.deepStrictEqual(seen.messages, [], what);
    }
  });

  it('a claimed length of many gigabytes is refused before any of it is waited for', async () => {
    const { port } = await serve();
    const peer = await join(port);
    const huge = Buffer.concat([Buffer.from([0x81, 255]), Buffer.from([0x7f, 0, 0, 0, 0, 0, 0, 0]), Buffer.alloc(4)]);
    peer.connection.write(huge);
    assert.equal((await peer.frame()).payload.readUInt16BE(0), 1009);
    peer.connection.destroy();
  });

  it('answers a goodbye and closes; and is told of one that never came', async () => {
    const first = await serve();
    const peer = await join(first.port);
    peer.connection.write(frame(0x88, Buffer.concat([Buffer.from([4001 >> 8, 4001 & 255]), Buffer.from('bye')])));
    assert.equal((await peer.frame()).payload.readUInt16BE(0), 4001);
    await peer.over();
    await until(() => first.seen.closed.length === 1);
    assert.deepStrictEqual(first.seen.closed, [4001]);

    const second = await serve();
    (await join(second.port)).connection.destroy();
    await until(() => second.seen.closed.length === 1);
    assert.deepStrictEqual(second.seen.closed, [1006]);
  });

  it('our goodbye waits for the answer, and sends nothing after it', async () => {
    const { port, seen } = await serve();
    const peer = await join(port);
    seen.sockets[0]?.close(1001, 'done');
    seen.sockets[0]?.send('late');
    assert.equal(seen.sockets[0]?.open, false);
    const goodbye = await peer.frame();
    assert.deepStrictEqual([goodbye.payload.readUInt16BE(0), goodbye.payload.subarray(2).toString()], [1001, 'done']);
    assert.equal(peer.ended, false);
    peer.connection.write(frame(0x88, goodbye.payload));
    await peer.over();
    assert.deepStrictEqual(seen.closed, [1001]);
  });

  it('a peer that has gone quiet is let go', async () => {
    const { port, seen } = await serve({ heartbeat: 30 });
    const peer = await join(port);
    assert.equal((await peer.frame()).first, 0x89);
    await peer.over();
    assert.deepStrictEqual(seen.closed, [1006]);
  });

  it('a peer that answers pings stays', async () => {
    const { port, seen } = await serve({ heartbeat: 30 });
    const peer = await join(port);
    for (let i = 0; i < 6; i++) {
      assert.equal((await peer.frame()).first, 0x89);
      peer.connection.write(frame(0x8a, ''));
    }
    assert.deepStrictEqual(seen.closed, []);
    peer.connection.destroy();
  });

  it('a peer that does not take what it is sent is let go, not kept in memory', async () => {
    const { port, seen } = await serve({ maxWaiting: 1 << 20 });
    const peer = await join(port);
    peer.connection.pause();
    const text = 'x'.repeat(1 << 19);
    for (let i = 0; i < 200 && seen.closed.length === 0; i++) seen.sockets[0]?.send(text);
    assert.deepStrictEqual(seen.closed, [1013]);
  });

  it('a peer that only asks whether we are there gets one answer when it reads again, not one for each', async () => {
    const { port, seen } = await serve({ maxWaiting: 1 << 20 });
    const peer = await join(port);
    peer.connection.pause();
    const pings = Buffer.concat(Array.from({ length: 2000 }, (_, i) => frame(0x89, String(i).padStart(120, '.'))));
    for (let i = 0; i < 40; i++) {
      peer.connection.write(pings);
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    peer.connection.write(frame(0x81, 'still here'));
    await until(() => seen.messages.length === 1);
    assert.deepStrictEqual(seen.closed, [], 'nothing piled up');
    peer.connection.resume();
    // whatever was let go, the latest is answered
    let last = '';
    while (!last.endsWith('.1999')) last = (await peer.frame()).payload.toString();
    seen.sockets[0]?.send('and heard');
    let next = await peer.frame();
    while (next.first === 0x8a) next = await peer.frame();
    assert.equal(next.payload.toString(), 'and heard');
    peer.connection.destroy();
  });

  it('counts the parts of a message, since an empty one has no bytes to count', async () => {
    const { port, seen } = await serve();
    const peer = await join(port);
    const empty = Buffer.concat([frame(0x01, ''), ...Array.from({ length: 9000 }, () => frame(0x00, ''))]);
    peer.connection.write(empty);
    const { first, payload } = await peer.frame();
    assert.equal(first, 0x88);
    assert.equal(payload.readUInt16BE(0), 1009);
    assert.match(payload.subarray(2).toString(), /parts/);
    assert.deepStrictEqual(seen.messages, []);
    // many parts are fine
    const other = await join(port);
    other.connection.write(Buffer.concat([frame(0x01, 'a'), ...Array.from({ length: 5000 }, () => frame(0x00, 'b')), frame(0x80, 'c')]));
    await until(() => seen.messages.length === 1);
    assert.equal(seen.messages[0], `a${'b'.repeat(5000)}c`);
    peer.connection.destroy();
    other.connection.destroy();
  });

  it('a message that whoever hears it fails on ends the connection, and nothing else', async () => {
    const { port, seen } = await serve({ message: () => void JSON.stringify(JSON.parse(`${'['.repeat(200_000)}${']'.repeat(200_000)}`)) });
    const peer = await join(port);
    peer.connection.write(frame(0x81, 'anything'));
    const { first, payload } = await peer.frame();
    assert.deepStrictEqual([first, payload.readUInt16BE(0)], [0x88, 1011]);
    peer.connection.destroy();
    await until(() => seen.closed.length === 1);
    assert.deepStrictEqual(seen.closed, [1011]);
    (await join(port)).connection.destroy();
  });

  it('asks for the limits each time, so a peer can be given more once it is known', async () => {
    let most = 10;
    const { port, seen } = await serve({ maxMessage: () => most });
    const [one, two] = [await join(port), await join(port)];
    one.connection.write(frame(0x81, 'x'.repeat(11)));
    assert.equal((await one.frame()).payload.readUInt16BE(0), 1009);
    most = 20;
    two.connection.write(frame(0x81, 'x'.repeat(11)));
    await until(() => seen.messages.length === 1);
    one.connection.destroy();
    two.connection.destroy();
  });

  it('speaks with a client we did not write', { skip: typeof WebSocket === 'undefined' ? 'this Node has no WebSocket client' : false }, async () => {
    const { port } = await serve({ message: (text, socket) => socket.send(`back: ${text}`) });
    const client = new WebSocket(`ws://127.0.0.1:${port}/`);
    await new Promise((resolve) => client.addEventListener('open', resolve));
    const long = '€'.repeat(100_000);
    client.send(long);
    const answer = await new Promise<string>((resolve) => client.addEventListener('message', (event) => resolve(String(event.data)), { once: true }));
    assert.equal(answer, `back: ${long}`);
    const closed = new Promise<number>((resolve) => client.addEventListener('close', (event) => resolve(event.code)));
    client.close(1000);
    assert.equal(await closed, 1000);
  });

  it('the key of the standard is worked out as the standard says', () => {
    assert.equal(createHash('sha1').update(`${KEY}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64'), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
  });
});
