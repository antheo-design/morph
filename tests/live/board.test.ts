import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Capsule, CapsuleLeft } from '../../src/capsule/index.js';
import { ONLY_ACTIONS } from '../../src/capsule/runtime/store.js';
import { Board, Pane } from '../../src/live/page/board.js';
import type { VersionNews } from '../../src/live/page/messages.js';

const capsule = (n: number, more: Record<string, number> = {}): Capsule => ({ format: 'antheo-capsule', version: 1, time: Math.random(), root: 'C', instances: [{ place: [], component: 'C', cells: Object.entries({ n, ...more }) }], elements: [], things: [], left: [] });
const news = (version: number, firsts: Record<string, string> = { 'C/n': '0' }): VersionNews => ({ kind: 'version', framework: 'react', version, vendor: '', status: 'clean', notes: [], problem: null, firsts, staying: [] });
const cells = (c: Capsule | null): unknown => Object.fromEntries(c?.instances[0]?.cells ?? []);

/** A component that is only its state, on stages that write down what happens to them. */
function world(options: { fails?: (version: number) => string | null; slow?: boolean; reducer?: boolean } = {}) {
  const log: string[] = [];
  const reports: [string | null, string[]][] = [];
  const states: Record<string, number>[] = [];
  const pane = new Pane({
    open: async ({ version }) => {
      log.push(`open ${version}`);
      if (options.slow) await new Promise((resolve) => setTimeout(resolve, 5));
      return {
        start: async (given) => {
          const wrong = options.fails?.(version);
          if (wrong) throw new Error(wrong);
          const state: Record<string, number> = { n: 0, ...(cells(given) as Record<string, number>) };
          states.push(state);
          log.push(`start ${version} ${JSON.stringify(state)}`);
          return {
            left: [],
            pack: () => capsule(state.n!, Object.fromEntries(Object.entries(state).filter(([k]) => k !== 'n'))),
            follow: async (next): Promise<CapsuleLeft[]> => {
              if (options.reducer) return [{ place: [], name: 'n', at: '', why: ONLY_ACTIONS }];
              Object.assign(state, cells(next));
              log.push(`follow ${state.n}`);
              return [];
            },
            close: async () => void log.push(`close ${version}`),
          };
        },
        show: () => void log.push(`show ${version}`),
        remove: () => void log.push(`remove ${version}`),
      };
    },
    report: (problem, left) => void reports.push([problem, left.map((l) => l.name)]),
  });
  return { pane, log, reports, state: () => states.at(-1)! };
}

describe('one version of the component on the page', () => {
  it('a new version goes on with the state, and the old one leaves only then', async () => {
    const { pane, log, state } = world();
    await pane.bring(news(1));
    state().n = 5;
    await pane.bring(news(2));
    assert.deepStrictEqual(log, ['open 1', 'start 1 {"n":0}', 'show 1', 'open 2', 'start 2 {"n":5}', 'show 2', 'close 1', 'remove 1']);
  });

  it('one that fails leaves the old one as it was, and the next goes on from there', async () => {
    const { pane, log, reports, state } = world({ fails: (version) => (version === 2 ? 'x is not defined' : null) });
    await pane.bring(news(1));
    state().n = 5;
    await pane.bring(news(2));
    assert.deepStrictEqual(reports.at(-1), ['x is not defined', []]);
    assert.deepStrictEqual(cells(pane.pack()), { n: 5 });
    assert.deepStrictEqual(log.slice(-2), ['open 2', 'remove 2']);
    await pane.bring(news(3));
    assert.ok(log.includes('start 3 {"n":5}'));
    assert.deepStrictEqual(reports.at(-1), [null, []]);
  });

  it('a first value that was edited is shown, also when a version between failed', async () => {
    const { pane, state } = world({ fails: (version) => (version === 2 ? 'no' : null) });
    await pane.bring(news(1, { 'C/n': '0', 'C/open': 'false' }));
    Object.assign(state(), { n: 5, open: 1 });
    await pane.bring(news(2, { 'C/n': '7', 'C/open': 'false' }));
    await pane.bring(news(3, { 'C/n': '7', 'C/open': 'false', 'C/more': '1' }));
    assert.deepStrictEqual(state(), { n: 0, open: 1 });
  });

  it('several edits while one starts: straight to the last', async () => {
    const { pane, log } = world({ slow: true });
    const all = [pane.bring(news(1)), pane.bring(news(2)), pane.bring(news(3)), pane.bring(news(4))];
    await Promise.all(all);
    assert.deepStrictEqual(log.filter((l) => l.startsWith('open')), ['open 1', 'open 4'].slice(log[0] === 'open 1' ? 0 : 1));
    assert.equal(log.filter((l) => l.startsWith('show')).at(-1), 'show 4');
  });

  it('a reducer is brought along by a new start', async () => {
    const { pane, log } = world({ reducer: true });
    await pane.bring(news(1));
    await pane.take(capsule(9));
    assert.deepStrictEqual(log.slice(3), ['open 1', 'start 1 {"n":9}', 'show 1', 'close 1', 'remove 1']);
  });

  it('takes the last of several states, and closes', async () => {
    const { pane, log } = world();
    await pane.bring(news(1));
    await Promise.all([pane.take(capsule(1)), pane.take(capsule(2)), pane.take(capsule(3))]);
    assert.deepStrictEqual(log.slice(3), ['follow 3']);
    await pane.close();
    assert.equal(pane.pack(), null);
    assert.deepStrictEqual(log.slice(-2), ['close 1', 'remove 1']);
  });
});

describe('versions in step', () => {
  async function board() {
    const told: unknown[] = [];
    const b = new Board({ tell: (c) => void told.push(cells(c)) });
    const [react, vue, svelte] = [world(), world(), world()];
    for (const [name, { pane }] of Object.entries({ react, vue, svelte })) {
      await pane.bring(news(1));
      b.panes.set(name, pane);
    }
    const quiet = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));
    return { b, told, react, vue, svelte, quiet };
  }

  it('the others follow the one that is used, once for each change', async () => {
    const { b, told, react, vue, svelte, quiet } = await board();
    react.state().n = 3;
    b.step(0);
    await quiet();
    assert.equal(vue.state().n, 0, 'nobody used it yet');
    b.touch('react', 0);
    for (let i = 0; i < 5; i++) b.step(i * 16);
    await quiet();
    assert.deepStrictEqual([vue.state().n, svelte.state().n, told], [3, 3, [{ n: 3 }]]);
    assert.deepStrictEqual(vue.log.filter((l) => l.startsWith('follow')), ['follow 3']);
    // now a person goes on in another one
    vue.state().n = 4;
    b.touch('vue', 100);
    b.step(100);
    await quiet();
    assert.deepStrictEqual([react.state().n, svelte.state().n], [4, 4]);
  });

  it('looks with every frame only for a while after somebody did something', async () => {
    const { b, react, vue, quiet } = await board();
    b.touch('react', 0);
    b.step(10);
    react.state().n = 1;
    b.step(5000);
    await quiet();
    assert.equal(vue.state().n, 0);
    b.setRight();
    await quiet();
    assert.equal(vue.state().n, 1);
  });

  it('sets right what a timer of one of them changed', async () => {
    const { b, vue, quiet, told } = await board();
    b.touch('react', 0);
    b.step(0);
    await quiet();
    vue.state().n = 8;
    b.setRight();
    await quiet();
    assert.deepStrictEqual([vue.state().n, told.length], [0, 1]);
  });

  it('apart: each goes its own way until one hands its state on', async () => {
    const { b, react, vue, quiet } = await board();
    b.together = false;
    react.state().n = 2;
    b.touch('react', 0);
    b.step(0);
    b.hear(capsule(9));
    await quiet();
    assert.equal(vue.state().n, 0);
    b.handOn('react');
    await quiet();
    assert.equal(vue.state().n, 2);
  });

  it('apart: a component sent here from a phone comes to all of them, one that only changed there does not', async () => {
    const { b, react, vue, quiet } = await board();
    b.together = false;
    b.hear(capsule(4));
    b.hear(capsule(6), true);
    await quiet();
    assert.deepStrictEqual([react.state().n, vue.state().n], [6, 6]);
    assert.ok(![...react.log, ...vue.log].includes('follow 4'));
  });

  it('what another window tells is taken by all and not told back', async () => {
    const { b, react, vue, told, quiet } = await board();
    b.touch('react', 0);
    b.hear(capsule(6));
    b.step(1);
    b.setRight();
    await quiet();
    assert.deepStrictEqual([react.state().n, vue.state().n, told], [6, 6, []]);
  });
});
