import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { KIT } from '../native.js';
import { PACKAGE_ROOT } from '../helpers.js';
import type { Screen } from '../../src/native-check/render/index.js';
import { textsOf } from './shown.js';
import { sideBySide, type Together } from './side-by-side.js';
import { needsPage } from './web-page.js';

/** What a person does: presses, types (with '\b' for Backspace and '\n' for Enter), chooses from a list, or waits. */
export type Step = ['press', name: string, role?: string] | ['type', field: string, text: string] | ['choose', field: string, option: string] | ['wait', ms: number];

/** Text on a phone, in points: `text-sm` is `[14, 20]`. */
export interface Look {
  /** the size of the text and the height of its line; undefined where no style says it, so that the font decides */
  text?: [size: number, line: number | undefined];
  color?: string;
  weight?: number;
  align?: 'left' | 'center' | 'right';
}

/** One component of tests/fixtures/native-app and what is done with it. */
export interface App extends Omit<Together, 'component'> {
  file: string;
  component: string;
  /** what the compiler has to say about it, by code; nothing means that the output does all of it */
  says?: string[];
  /**
   * What some words on it look like before anything is done, worked out from the CSS of the component: the size of a class
   * of Tailwind or of its style sheet, the colour that is handed down to them. Only what is named is compared.
   */
  looks?: Record<string, Look>;
  /** the same after all steps */
  looksThen?: Record<string, Look>;
  steps: Step[];
  /** words that stand there at the end and did not at first: the steps have done something. Left out where nothing on it changes. */
  ends?: string | RegExp;
  /** what its props were called with, on both sides */
  calls?: unknown[][];
  /** the links that were opened, on both sides */
  opened?: string[];
}

export const FIXTURES = join(PACKAGE_ROOT, 'tests/fixtures/native-app');

const needs = KIT ? needsPage : { skip: 'needs React Native: set MORPH_NATIVE_KIT to a folder that has it in node_modules' };

/** A test for each: React and the phone side by side, compared after every step. */
export function apps(list: readonly App[]): void {
  for (const { file, component, says = [], looks = {}, looksThen = {}, steps, ends, calls = [], opened = [], ...together } of list) {
    test(`${file}: the phone does what React does`, needs, async () => {
      const app = await sideBySide(join(FIXTURES, `${file}.tsx`), { component, ...together });
      const isThere = (): boolean => (typeof ends === 'string' ? app.screen.text().includes(ends) : !!ends?.test(app.screen.text()));
      assert.equal(isThere(), false, `${String(ends)} is there before anything was done`);
      compareLooks(app.screen, looks);
      for (const step of steps) {
        if (step[0] === 'press') await app.press(step[1], step[2]);
        else if (step[0] === 'type') await app.type(step[1], step[2]);
        else if (step[0] === 'choose') await app.choose(step[1], step[2]);
        else await app.advance(step[1]);
      }
      assert.ok(isThere() || (ends === undefined && calls.length + opened.length > 0), `${String(ends)} is not there at the end:\n${app.screen.print()}`);
      compareLooks(app.screen, looksThen);
      assert.deepEqual(app.calls(), calls);
      assert.deepEqual(app.page.opened, opened);
      await app.done();
      const said = [...new Set(app.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code))].sort();
      assert.deepEqual(said, [...says].sort(), JSON.stringify(app.diagnostics.filter((d) => d.severity !== 'info'), null, 1));
      assert.equal(app.status, says.length ? 'partial' : 'clean');
    });
  }
}

function compareLooks(screen: Screen, looks: Record<string, Look>): void {
  for (const [words, { text, color, weight, align }] of Object.entries(looks)) {
    const [style] = textsOf(screen, words);
    assert.ok(style, `no text says ${words}:\n${screen.print()}`);
    const { fontSize, lineHeight, fontWeight, textAlign } = style;
    if (text) assert.deepEqual([fontSize, lineHeight], text, words);
    if (color) assert.equal(style.color, color, words);
    if (weight) assert.equal(Number(fontWeight), weight, words);
    if (align) assert.equal(textAlign, align, words);
  }
}
