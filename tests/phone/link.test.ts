import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { afterEach, describe, it } from 'node:test';
import { CAPSULE_FORMAT, CAPSULE_VERSION, type Capsule } from '../../src/capsule/types.js';
import { isPrivate, localAddresses, startPhoneLink, type PhoneLink, type PhoneLinkOptions } from '../../src/phone/link.js';
import type { FromPhone, ToPhone } from '../../src/phone/messages.js';

const ends: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end();
});

async function start(options: Partial<PhoneLinkOptions> = {}): Promise<PhoneLink & { got: [Capsule, boolean][]; counts: number[] }> {
  const got: [Capsule, boolean][] = [];
  const counts: number[] = [];
  const link = await startPhoneLink({ state: (capsule, sent) => void got.push([capsule, sent]), phones: (n) => void counts.push(n), ...options });
  ends.push(link.close);
  return Object.defineProperties({ got, counts } as never, Object.getOwnPropertyDescriptors(link));
}

const capsule = (count: number): Capsule => ({ format: CAPSULE_FORMAT, version: CAPSULE_VERSION, time: 1, root: 'Counter', instances: [{ place: [], component: 'Counter', cells: [['count', count]] }], elements: [], things: [], left: [] });

/** A phone, as Node's own WebSocket. */
class Phone {
  private readonly heard: ToPhone[] = [];
  private wake: (() => void) | null = null;
  closed: number | null = null;
  private constructor(private readonly socket: WebSocket) {
    socket.onmessage = (e) => {
      this.heard.push(JSON.parse(String(e.data)) as ToPhone);
      this.wake?.();
    };
    socket.onclose = (e) => {
      this.closed = e.code;
      this.wake?.();
    };
  }
  static async at(port: number): Promise<Phone> {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/phone`);
    const phone = new Phone(socket);
    ends.push(() => socket.close());
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error('no connection'));
    });
    return phone;
  }
  say(message: FromPhone | object): void {
    this.socket.send(JSON.stringify(message));
  }
  raw(text: string): void {
    this.socket.send(text);
  }
  async next(): Promise<ToPhone | null> {
    while (!this.heard.length && this.closed === null) await new Promise<void>((resolve) => (this.wake = resolve));
    return this.heard.shift() ?? null;
  }
  close(): void {
    this.socket.close();
  }
}

function status(port: number, headers: Record<string, string>, path = '/phone'): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ host: '127.0.0.1', port, path, headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', ...headers }, agent: false }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    request.on('upgrade', (_, connection) => {
      connection.destroy();
      resolve(101);
    });
    request.on('error', reject).end();
  });
}

describe('phone: the link', () => {
  it('carries a state both ways once the phone gave the code', async () => {
    const link = await start();
    const phone = await Phone.at(link.port);
    phone.say({ kind: 'pair', code: link.code() });
    assert.equal((await phone.next())?.kind, 'paired');
    assert.equal(link.phones, 1);
    link.send(capsule(3), true);
    assert.deepEqual(await phone.next(), { kind: 'state', capsule: capsule(3), sent: true });
    phone.say({ kind: 'state', capsule: capsule(4), sent: true });
    phone.say({ kind: 'state', capsule: 'nothing', sent: true });
    assert.equal((await phone.next())?.kind, 'refused');
    assert.deepEqual(link.got, [[capsule(4), true]]);
  });

  it('gives nothing to a phone that is not paired and takes nothing from it', async () => {
    const link = await start();
    const [stranger, phone] = [await Phone.at(link.port), await Phone.at(link.port)];
    link.code();
    stranger.say({ kind: 'state', capsule: capsule(9), sent: true });
    assert.deepEqual(await stranger.next(), { kind: 'refused', why: 'Give the code on the laptop first.' });
    for (const text of ['', '[]', 'null', '{"kind":"pair","code":5}', '{"kind":"again"}', '{"kind":"__proto__"}']) {
      stranger.raw(text);
      assert.equal((await stranger.next())?.kind, 'refused', text);
    }
    phone.say({ kind: 'pair', code: link.code() });
    assert.equal((await phone.next())?.kind, 'paired');
    link.send(capsule(1), true);
    assert.equal((await phone.next())?.kind, 'state');
    stranger.say({ kind: 'again', token: 'x' });
    assert.equal((await stranger.next())?.kind, 'refused', 'the state went past it');
    assert.deepEqual(link.got, []);
  });

  it('knows a phone again that was asleep', async () => {
    const link = await start();
    const phone = await Phone.at(link.port);
    phone.say({ kind: 'pair', code: link.code() });
    const paired = await phone.next();
    assert.ok(paired?.kind === 'paired');
    phone.close();
    while (link.phones) await new Promise((resolve) => setTimeout(resolve, 5));
    const back = await Phone.at(link.port);
    back.say({ kind: 'again', token: paired.token });
    assert.deepEqual(await back.next(), paired);
    assert.deepEqual(link.counts, [1, 0, 1]);
  });

  it('does not talk to web pages, to names pointed at this machine, or about anything else', async () => {
    const { port } = await start();
    const host = `127.0.0.1:${port}`;
    assert.equal(await status(port, { Host: host }), 101);
    assert.equal(await status(port, { Host: host, Origin: `http://${host}` }), 101, 'what the app on an Android phone sends');
    assert.equal(await status(port, { Host: host, Origin: 'https://evil.example' }), 403);
    assert.equal(await status(port, { Host: host, Origin: 'null' }), 403);
    assert.equal(await status(port, { Host: `evil.example:${port}`, Origin: `http://evil.example:${port}` }), 403);
    assert.equal(await status(port, { Host: host }, '/'), 404);
    assert.equal(await status(port, { Host: host, Upgrade: 'h2c' }), 400);
    assert.equal((await fetch(`http://${host}/phone`)).status, 404);
  });

  it('has room for a few phones only', async () => {
    const link = await start();
    for (let i = 0; i < 8; i++) {
      const phone = await Phone.at(link.port);
      phone.say({ kind: 'pair', code: link.code() });
      assert.equal((await phone.next())?.kind, 'paired');
    }
    const one = await Phone.at(link.port);
    one.say({ kind: 'pair', code: link.code() });
    assert.deepEqual(await one.next(), { kind: 'refused', why: 'Too many phones are connected.' });
  });

  it('keeps no phone out for devices that never give a code', async () => {
    const link = await start({ patience: 300 });
    const strangers: Phone[] = [];
    for (let i = 0; i < 12; i++) strangers.push(await Phone.at(link.port));
    // they are all of one address here, and a newer connection takes the place of the oldest
    const phone = await Phone.at(link.port);
    phone.say({ kind: 'pair', code: link.code() });
    assert.equal((await phone.next())?.kind, 'paired');
    // nobody stays for long without a code, and whoever gave it does
    for (const stranger of strangers) assert.equal(await stranger.next(), null);
    assert.ok(strangers.every((s) => s.closed === 1008), String(strangers.map((s) => s.closed)));
    link.send(capsule(5), false);
    assert.equal((await phone.next())?.kind, 'state');
  });

  it('takes no long message and no endless tries from a device without the code', async () => {
    const link = await start();
    link.code();
    const long = await Phone.at(link.port);
    long.raw(JSON.stringify({ kind: 'pair', code: '1'.repeat(2000) }));
    assert.equal(await long.next(), null);
    assert.equal(long.closed, 1009);
    const stubborn = await Phone.at(link.port);
    for (let i = 0; i < 12; i++) stubborn.say({ kind: 'hello' });
    let heard = 0;
    while (await stubborn.next()) heard++;
    assert.deepEqual([heard, stubborn.closed], [10, 1008]);
  });

  it('goes on after a message nobody can read', async () => {
    const link = await start();
    const phone = await Phone.at(link.port);
    phone.say({ kind: 'pair', code: link.code() });
    await phone.next();
    for (const deep of [`${'['.repeat(200_000)}${']'.repeat(200_000)}`, `${'{"a":'.repeat(100_000)}1${'}'.repeat(100_000)}`]) {
      phone.raw(`{"kind":"state","capsule":${deep}}`);
      assert.deepEqual(await phone.next(), { kind: 'refused', why: 'That message could not be read.' });
    }
    phone.say({ kind: 'state', capsule: capsule(2), sent: false });
    phone.say({ kind: 'state', capsule: null });
    assert.equal((await phone.next())?.kind, 'refused');
    assert.deepEqual(link.got, [[capsule(2), false]]);
  });

  it('says goodbye when it closes', async () => {
    const link = await start();
    const phone = await Phone.at(link.port);
    await link.close();
    assert.equal(await phone.next(), null);
    assert.equal(phone.closed, 1001);
    await assert.rejects(Phone.at(link.port));
  });

  it('tells a local address from one of the internet', () => {
    for (const a of ['127.0.0.1', '10.1.2.3', '172.31.0.9', '192.168.1.20', '::ffff:192.168.1.20', 'fe80::1%eth0', 'fd12::1', '::1', '100.80.1.1']) assert.ok(isPrivate(a), a);
    for (const a of ['8.8.8.8', '172.32.0.1', '192.169.1.1', '::ffff:8.8.8.8', '2001:4860::1', '', 'localhost', '100.128.0.1']) assert.ok(!isPrivate(a), a);
  });

  it('names the address of the real network first', () => {
    const at = (address: string, internal = false): never => ({ address, internal, family: 'IPv4', netmask: '', mac: '', cidr: null }) as never;
    assert.deepEqual(localAddresses({ lo: [at('127.0.0.1', true)], 'vEthernet (WSL)': [at('172.20.0.1')], docker0: [at('192.168.65.1')], 'Wi-Fi': [at('192.168.1.7'), at('169.254.3.3')], Ethernet: [at('10.0.0.4')], out: [at('81.2.3.4')] }), ['192.168.1.7', '10.0.0.4', '192.168.65.1', '172.20.0.1', '169.254.3.3']);
    // VirtualBox calls its adapter `Ethernet 2`; the maker is in its hardware address
    const by = (address: string, mac: string): never => ({ address, mac, internal: false, family: 'IPv4', netmask: '', cidr: null }) as never;
    const all = { 'Ethernet 2': [by('192.168.56.1', '0a:00:27:00:00:0b')], 'Wi-Fi': [by('192.168.1.20', '3c:21:9c:00:00:01')], Ethernet: [by('10.0.0.4', '3c:21:9c:00:00:02')] };
    assert.deepEqual(localAddresses(all), ['192.168.1.20', '10.0.0.4', '192.168.56.1']);
    // the network the machine itself uses comes first, and a tunnel does not even then
    assert.deepEqual(localAddresses(all, '10.0.0.4'), ['10.0.0.4', '192.168.1.20', '192.168.56.1']);
    assert.deepEqual(localAddresses({ ...all, tun0: [at('10.8.0.2')] }, '10.8.0.2'), ['192.168.1.20', '10.0.0.4', '10.8.0.2', '192.168.56.1']);
  });
});
