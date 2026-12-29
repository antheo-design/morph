import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { KIT } from '../native.js';
import { PACKAGE_ROOT } from '../helpers.js';
import type { Step } from './app-set.js';
import { sideBySide } from './side-by-side.js';
import { needsPage } from './web-page.js';

/**
 * Ordinary React components that were written before anybody looked at what the compiler could do with them, and that
 * came out wrong or incomplete the first time (tests/fixtures/unseen, with what is done to each in cases.json). They are
 * kept as they were written: the page and the phone take the same steps and have to say and do the same after each.
 */
interface Case {
  file: string;
  component: string;
  props?: Record<string, unknown>;
  spies?: string[];
  /** what the network answers, by address */
  fetch?: Record<string, unknown>;
  /** the component throws on purpose, and React writes that to the console */
  quiet?: boolean;
  /** the codes of what the compiler has to say; nothing means that the output does all of it */
  says?: string[];
  steps: Step[];
}

const FIXTURES = join(PACKAGE_ROOT, 'tests/fixtures/unseen');
const cases = JSON.parse(readFileSync(join(FIXTURES, 'cases.json'), 'utf8')) as Case[];

const needs = KIT ? needsPage : { skip: 'needs React Native: set MORPH_NATIVE_KIT to a folder that has it in node_modules' };

/** A test for each component of one part of the set. */
export function unseen(part: number, of: number): void {
  for (const one of cases.filter((_, i) => i % of === part)) {
    test(`${one.file}: the phone does what React does`, needs, () => run(one));
  }
}

async function run({ file, component, props = {}, spies = [], fetch = {}, quiet = false, says = [], steps }: Case): Promise<void> {
  const answer = (url: unknown): { status: number; body: unknown } => {
    const found = fetch[String(url)] as { status?: number; body?: unknown } | undefined;
    if (found === undefined) return { status: 404, body: {} };
    return typeof found === 'object' && found.status !== undefined && 'body' in found ? { status: found.status, body: found.body } : { status: 200, body: found };
  };
  const app = await sideBySide(join(FIXTURES, file), {
    component, props, spies, quiet,
    notes: /Put <OverlayHost>/,
    ready: (window) => {
      const page = window as unknown as Record<string, unknown>;
      page['scrollTo'] = () => {};
      page['fetch'] = async (url: unknown) => {
        const { status, body } = answer(url);
        return { ok: status < 400, status, json: async () => JSON.parse(JSON.stringify(body)) as unknown, text: async () => JSON.stringify(body) };
      };
    },
    phone: { answers: { fetch: answer } },
  });
  const first = app.screen.print();
  let moved = steps.length === 0;
  for (const step of steps) {
    if (step[0] === 'press') await app.press(step[1], step[2]);
    else if (step[0] === 'type') await app.type(step[1], step[2]);
    else if (step[0] === 'choose') await app.choose(step[1], step[2]);
    else await app.advance(step[1]);
    moved ||= app.screen.print() !== first || app.calls().length > 0 || app.page.opened.length > 0;
  }
  assert.ok(moved, `the steps did nothing:\n${first}`);
  if (quiet) {
    await app.screen.unmount();
    await app.page.close();
  } else await app.done();
  const said = app.diagnostics.filter((d) => d.severity !== 'info');
  assert.deepEqual([...new Set(said.map((d) => d.code))].sort(), says, JSON.stringify(said, null, 1));
  assert.equal(app.status, says.length ? 'partial' : 'clean');
}
