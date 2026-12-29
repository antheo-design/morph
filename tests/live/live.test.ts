import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { afterEach, describe, it } from 'node:test';
import { startLive, type Live, type LiveOptions } from '../../src/live/live.js';
import type { FromServer, PhoneNews, VersionNews } from '../../src/live/page/messages.js';
import type { ToPhone } from '../../src/phone/messages.js';
import { tempProject } from '../helpers.js';

const CODE = `import { useState } from 'react';
export function Counter({ onPick }: { onPick?: (n: number) => void }) {
  const [count, setCount] = useState(0);
  return <button className="text-red-600" onClick={() => { setCount(count + 1); onPick?.(count); }}>{count}</button>;
}
`;
const STATE = { format: 'antheo-capsule', version: 1, time: 1, root: 'Counter', instances: [{ place: [], component: 'Counter', cells: [['count', 3]] }], elements: [], things: [], left: [] };

class Window_<Message = FromServer> {
  readonly heard: Message[] = [];
  constructor(readonly socket: WebSocket) {
    socket.addEventListener('message', ({ data }) => void this.heard.push(JSON.parse(String(data)) as Message));
  }
  say(message: object): void {
    this.socket.send(JSON.stringify(message));
  }
  async until<T extends Message>(test: (m: Message) => m is T): Promise<T> {
    for (let i = 0; i < 500; i++) {
      const found = this.heard.find(test);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`not heard; heard ${JSON.stringify(this.heard).slice(0, 2000)}`);
  }
}
const version = (framework: string, n: number) => (m: FromServer): m is VersionNews => m.kind === 'version' && m.framework === framework && m.version === n;

describe('live server', () => {
  const ends: (() => Promise<void> | void)[] = [];
  afterEach(async () => {
    for (const end of ends.splice(0).reverse()) await end();
  });
  async function started(more: Pick<LiveOptions, 'phone'> = {}): Promise<{ live: Live; file: string; open: () => Window_; get: (path: string) => Promise<Response> }> {
    const project = tempProject({ 'Counter.tsx': CODE });
    ends.push(project.remove);
    const live = await startLive(project.file('Counter.tsx'), { targets: ['react', 'vue'], root: project.dir, ...more });
    ends.push(live.close);
    return {
      live,
      file: project.file('Counter.tsx'),
      get: (path) => fetch(new URL(path, live.url)),
      open: () => {
        const own = new Window_(new WebSocket(new URL('socket', live.url).href.replace('http', 'ws')));
        ends.push(() => own.socket.close());
        return own;
      },
    };
  }

  it('gives the page, each version and the packages', async () => {
    const { live, get, open } = await started();
    assert.match(live.url, /^http:\/\/127\.0\.0\.1:\d+\/[\w-]{24}\/$/);
    assert.match(await (await get('')).text(), /<main class="cards" id="cards">/);
    assert.match(await (await get('only/vue')).text(), /data-only="vue"/);
    assert.equal((await get('only/angular')).status, 404);
    assert.match(await (await get('live.js')).text(), /requestAnimationFrame/);
    assert.match(await (await get('live.css')).text(), /\.card/);
    const window = open();
    const hello = await window.until((m): m is Extract<FromServer, { kind: 'hello' }> => m.kind === 'hello');
    assert.deepStrictEqual(hello, { kind: 'hello', component: 'Counter', file: 'Counter.tsx', frameworks: ['react', 'vue'] });
    for (const framework of ['react', 'vue']) {
      const news = await window.until(version(framework, 1));
      assert.deepStrictEqual([news.problem, news.firsts], [null, { 'Counter/count': '0' }]);
      const html = await (await get(`frame/${framework}/1`)).text();
      const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]!);
      assert.equal(scripts.length, 2);
      const [vendor, own] = await Promise.all(scripts.map(async (src) => (await fetch(new URL(src, live.url))).text()));
      assert.match(vendor!, /morphVendor/);
      assert.match(own!, /morphFrame/);
      assert.match(await (await get(`css/${framework}/1`)).text(), /\.text-red-600/);
    }
    assert.equal((await get('frame/vue/9')).status, 404);
    assert.equal((await get('vendor/vue/none')).status, 404);
    // the file's own code is only for those who have the address
    assert.equal((await fetch(live.url.replace(/[\w-]{24}\/$/, ''))).status, 401);
  });

  it('tells every window of an edit, and of one that is wrong', async () => {
    const { file, open, get } = await started();
    const [one, two] = [open(), open()];
    await Promise.all([one.until(version('vue', 1)), two.until(version('vue', 1))]);
    writeFileSync(file, CODE.replace('useState(0)', 'useState(10)'));
    for (const window of [one, two]) {
      assert.deepStrictEqual((await window.until(version('react', 2))).firsts, { 'Counter/count': '10' });
      await window.until(version('vue', 2));
      const edit = await window.until((m): m is Extract<FromServer, { kind: 'edit' }> => m.kind === 'edit' && m.number === 2);
      assert.deepStrictEqual([edit.anew, edit.problem], [['Counter/count'], null]);
    }
    assert.equal((await get('frame/vue/1')).status, 200, 'a slow window can still load the one before');
    writeFileSync(file, CODE.replace('return <button', 'return <<button'));
    const wrong = await one.until((m): m is Extract<FromServer, { kind: 'edit' }> => m.kind === 'edit' && m.problem !== null);
    assert.match(wrong.problem!, /^Counter\.tsx, line \d+: /);
  });

  it('goes on by itself when a file the component names appears, or is put right', async () => {
    const { file, open, live } = await started();
    const window = open();
    await window.until(version('vue', 1));
    const part = file.replace('Counter.tsx', 'Part.tsx');
    writeFileSync(file, CODE.replace("from 'react';", "from 'react';\nimport { Part } from './Part';").replace('{count}</button>', '{count}<Part /></button>'));
    const waiting = await window.until((m): m is VersionNews => m.kind === 'version' && m.framework === 'vue' && m.problem !== null);
    assert.equal(waiting.version, 1);
    // only the file that was not there is written from here on
    writeFileSync(part, 'export function Part() { return <i>one</i; }\n');
    await window.until((m): m is VersionNews => m.kind === 'version' && m.framework === 'vue' && /Part\.tsx, line 1: /.test(m.problem ?? ''));
    writeFileSync(part, 'export function Part() { return <i>one</i>; }\n');
    for (const framework of ['react', 'vue']) assert.equal((await window.until(version(framework, 2))).problem, null);
    assert.match(live.session.versions.get('vue')!.js, /"one"|one/);
  });

  it('goes on after a message that is nested without end', async () => {
    const { open } = await started();
    const [one, two] = [open(), open()];
    await Promise.all([one.until(version('vue', 1)), two.until(version('vue', 1))]);
    one.socket.send(`{"kind":"state","capsule":${'['.repeat(200_000)}${']'.repeat(200_000)}}`);
    one.socket.send(JSON.stringify({ kind: 'state', capsule: STATE }));
    assert.deepStrictEqual((await two.until((m): m is Extract<FromServer, { kind: 'state' }> => m.kind === 'state')).capsule, STATE);
  });

  it('hands the state of one window to the others and to one that opens later, and reads it first', async () => {
    const { open } = await started();
    const [one, two] = [open(), open()];
    await Promise.all([one.until(version('vue', 1)), two.until(version('vue', 1))]);
    const isState = (m: FromServer): m is Extract<FromServer, { kind: 'state' }> => m.kind === 'state';
    for (const bad of ['no json', '7', '{"kind":"state"}', JSON.stringify({ kind: 'state', capsule: { ...STATE, version: 99 } }), JSON.stringify({ kind: 'run', code: '1' })]) one.socket.send(bad);
    one.socket.send(JSON.stringify({ kind: 'state', capsule: STATE }));
    assert.deepStrictEqual((await two.until(isState)).capsule, STATE);
    const late = open();
    assert.deepStrictEqual((await late.until(isState)).capsule, STATE);
    assert.deepStrictEqual([one.heard.filter(isState).length, two.heard.filter(isState).length], [0, 1]);
  });

  it('a phone joins with the code, takes the component over and sends it back', async () => {
    const { live, open } = await started({ phone: { port: 0 } });
    assert.ok(live.phone);
    const window = open();
    const news = (test: (m: PhoneNews) => boolean) => (m: FromServer): m is PhoneNews => m.kind === 'phone' && test(m);
    const { code } = await window.until(news((m) => m.phones === 0 && m.code !== null));
    const phone = new Window_<ToPhone>(new WebSocket(`ws://127.0.0.1:${live.phone.port}/phone`));
    ends.push(() => phone.socket.close());
    await new Promise((resolve) => phone.socket.addEventListener('open', resolve));
    phone.say({ kind: 'state', capsule: STATE, sent: true });
    await phone.until((m): m is Extract<ToPhone, { kind: 'refused' }> => m.kind === 'refused');
    phone.say({ kind: 'pair', code });
    await phone.until((m): m is Extract<ToPhone, { kind: 'paired' }> => m.kind === 'paired');
    // the code worked once, so the page no longer shows it
    await window.until(news((m) => m.phones === 1 && m.code === null));

    const states = <M extends FromServer | ToPhone>(list: readonly M[]): unknown[] => list.flatMap((m) => (m.kind === 'state' ? [[m.sent ?? false, m.capsule.time]] : []));
    const at = (time: number) => <M extends FromServer | ToPhone>(m: M): m is Extract<M, { kind: 'state' }> => m.kind === 'state' && m.capsule.time === time;
    window.say({ kind: 'state', capsule: { ...STATE, time: 2 } });
    window.say({ kind: 'to-phone', capsule: { ...STATE, time: 3 } });
    await phone.until(at(3));
    assert.deepStrictEqual(states(phone.heard), [[false, 2], [true, 3]]);
    phone.say({ kind: 'state', capsule: { ...STATE, time: 4 }, sent: false });
    phone.say({ kind: 'state', capsule: { ...STATE, time: 5 }, sent: true });
    await window.until(at(5));
    assert.deepStrictEqual(states(window.heard), [[false, 4], [true, 5]], 'and nothing of what was refused before');

    window.say({ kind: 'code' });
    assert.match((await window.until(news((m) => m.phones === 1 && m.code !== null))).code!, /^\d{6}$/);
  });

  it('has no way in for a phone when nobody asked for one', async () => {
    const { live, open } = await started();
    assert.equal(live.phone, null);
    const window = open();
    window.socket.addEventListener('open', () => window.say({ kind: 'code' }));
    await window.until(version('vue', 1));
    assert.ok(!window.heard.some((m) => m.kind === 'phone'));
  });

  it('says plainly that a file is not there', async () => {
    await assert.rejects(startLive('nowhere/Nothing.tsx', { targets: ['vue'] }), /There is no file nowhere\/Nothing\.tsx\./);
  });
});
