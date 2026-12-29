import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, afterEach, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import type { Capsule } from '../../src/capsule/types.js';
import { PHONE_APP } from '../../src/phone/app.generated.js';
import { startPhoneLink, type PhoneLink } from '../../src/phone/link.js';
import { PACKAGE } from '../readers/side-by-side.js';

/** The phone's end of the connection as the app has it, against the laptop's real one. */
interface Status { at: string; why?: string | null }
interface Laptop { status: Status; pair: (address: string, code: string) => void; send: (capsule: Capsule, sent: boolean) => boolean; wake: () => void; close: () => void }
interface App { Laptop: new (o: { changed: (s: Status) => void; state: (c: Capsule, sent: boolean) => void }) => Laptop; addressOf: (typed: string, port: number) => string | null }

const OUT = join(PACKAGE, `.test-build-phone-${process.pid}`);
after(() => rmSync(OUT, { recursive: true, force: true }));
let app: Promise<App> | null = null;
const loaded = (): Promise<App> => (app ??= (async () => {
  for (const [path, code] of Object.entries(PHONE_APP)) if (/^src\/(?:laptop|messages|capsule\/)/.test(path)) {
    mkdirSync(dirname(join(OUT, path)), { recursive: true });
    writeFileSync(join(OUT, path), code);
  }
  await build({ entryPoints: [join(OUT, 'src/laptop.ts')], outfile: join(OUT, 'laptop.mjs'), bundle: true, format: 'esm', logLevel: 'error' });
  return (await import(pathToFileURL(join(OUT, 'laptop.mjs')).href)) as App;
})());

const ends: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end();
});
const capsule = (count: number): Capsule => ({ format: 'antheo-capsule', version: 1, time: 1, root: 'Counter', instances: [{ place: [], component: 'Counter', cells: [['count', count]] }], elements: [], things: [], left: [] });

async function until(test: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (test()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`waited for ${what}`);
}
async function both(port = 0): Promise<{ link: PhoneLink; laptop: Laptop; went: string[]; came: [Capsule, boolean][]; got: [Capsule, boolean][] }> {
  const got: [Capsule, boolean][] = [];
  const came: [Capsule, boolean][] = [];
  const went: string[] = [];
  const link = await startPhoneLink({ port, state: (c, sent) => void got.push([c, sent]) });
  ends.push(link.close);
  const { Laptop } = await loaded();
  const laptop = new Laptop({ changed: (s) => void went.push(s.at), state: (c, sent) => void came.push([c, sent]) });
  ends.push(() => laptop.close());
  return { link, laptop, went, came, got };
}

describe('phone: the app’s connection', () => {
  it('pairs, and carries a component both ways', async () => {
    const { link, laptop, went, came, got } = await both();
    assert.equal(laptop.send(capsule(1), true), false);
    laptop.pair(`127.0.0.1:${link.port}`, link.code());
    await until(() => laptop.status.at === 'paired', 'the pairing');
    link.send(capsule(2), true);
    await until(() => came.length === 1, 'the component');
    assert.deepEqual(came, [[capsule(2), true]]);
    assert.ok(laptop.send(capsule(3), true));
    await until(() => got.length === 1, 'it to come back');
    assert.deepEqual(got, [[capsule(3), true]]);
    assert.deepEqual(went, ['asking', 'paired']);
  });

  it('says why it could not pair', async () => {
    const { link, laptop } = await both();
    const code = link.code();
    laptop.pair(`127.0.0.1:${link.port}`, code === '000000' ? '000001' : '000000');
    await until(() => laptop.status.at === 'away', 'the answer');
    assert.equal(laptop.status.why, 'That is not the code on the laptop.');
    laptop.pair('127.0.0.1:1', code);
    await until(() => laptop.status.at === 'away', 'nobody to answer');
    assert.match(laptop.status.why ?? '', /^No answer from 127\.0\.0\.1:1\./);
  });

  it('comes back by itself when the connection breaks, and pairs anew when Morph was started again', async () => {
    const first = await both();
    const { port } = first.link;
    first.laptop.pair(`127.0.0.1:${port}`, first.link.code());
    await until(() => first.laptop.status.at === 'paired', 'the pairing');
    await first.link.close();
    await until(() => first.laptop.status.at === 'lost', 'the loss');
    const second = await startPhoneLink({ port, state: () => {} });
    ends.push(second.close);
    first.laptop.wake();
    // another run of Morph has never seen this phone
    await until(() => first.laptop.status.at === 'away', 'the new run to refuse');
    assert.equal(first.laptop.status.why, 'This phone has to be paired again.');
    first.laptop.pair(`127.0.0.1:${port}`, second.code());
    await until(() => first.laptop.status.at === 'paired', 'the second pairing');
  });

  it('reads an address as people type it', async () => {
    const { addressOf } = await loaded();
    assert.equal(addressOf(' 192.168.1.7 ', 47470), '192.168.1.7:47470');
    assert.equal(addressOf('ws://10.0.0.2:5000/', 47470), '10.0.0.2:5000');
    for (const typed of ['', 'laptop', '192.168.1', '192.168.1.300', '192.168.1.7:99999', 'evil.example/192.168.1.7']) assert.equal(addressOf(typed, 1), null, typed);
  });
});
