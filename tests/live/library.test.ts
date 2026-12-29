import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import type { Capsule } from '../../src/capsule/index.js';
import type { InstrumentTarget } from '../../src/capsule/instrument/index.js';
import { PACKAGE_ROOT } from '../helpers.js';
import { cleanPage, clock, NO_PAGE } from '../readers/page.js';
import { build, pass } from './travel.js';

/**
 * The journey over everyday components nobody wrote for it. A component is used in one framework and goes on in another;
 * beside it, one that was in the other framework all the time is used in the same way. After the journey the two show the
 * same page, and after some more use they still do, so what arrived is the state and not a picture of it. A third one is
 * never started again and only follows, action by action.
 */
interface Entry { id: string; file: string; export: string; props?: Record<string, unknown>; children?: string }
const { components } = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'benchmark/manifest.json'), 'utf8')) as { components: Entry[] };
const FRAMEWORKS: InstrumentTarget[] = ['react', 'vue', 'svelte', 'angular'];
const JOURNEYS: [InstrumentTarget, InstrumentTarget][] = [['react', 'vue'], ['vue', 'react'], ['react', 'svelte'], ['svelte', 'react'], ['react', 'angular'], ['angular', 'react']];
const ONLY = process.env.MORPH_ONLY?.split(',');

/**
 * Where the two versions of a component are not the same to begin with, so neither can be the other's measure. Each of
 * these is a fault of the converted file, not of the journey; one that is gone has to leave this list.
 */
const NOT_ALIKE: Record<string, { why: string; only: RegExp }> = {
  toast: { why: 'closing one toast starts the time of the other again in React, whose effect follows a function made anew each time, and not in the converted files, which say so (effect-function-prop)', only: / (<li .+ <> <\/ol>|<\/ol> <> <li .+|(<main> <ol [^>]*>) <> \2 <li .+)$/ },
};

const TOUCHABLE = 'button, a, input, textarea, select, label, [role], [tabindex]';
const KEYS = ['ArrowDown', 'Enter', 'ArrowRight', ' ', 'Home', 'a', 'ArrowUp', 'End', 'Backspace', 'ArrowLeft'];

/** how often a component is used, all in all */
const ACTIONS = 11;
const FOCUS = /\nfocus .*$/;

// a page tells its console of an error nobody caught, which Node has no function for
globalThis.reportError ??= (error: unknown) => console.error('not caught on the page:', error);

/** Action number `i` on whatever stands at its place on the page: the same one in every framework. */
async function act(i: number): Promise<void> {
  const all = [...document.body.querySelectorAll<HTMLElement>(TOUCHABLE)];
  const el = all[(i * 5 + Math.floor(i / 7)) % (all.length || 1)];
  if (!el) return;
  const send = (kind: string, type: string, more: object = {}): void => void el.dispatchEvent(new (window as unknown as Record<string, new (t: string, o: object) => Event>)[kind]!(type, { bubbles: true, cancelable: true, ...more }));
  const at = { clientX: 12, clientY: 8, pointerId: 1, button: 0 };
  send('PointerEvent', 'pointerdown', at);
  send('MouseEvent', 'mousedown', at);
  el.focus();
  send('PointerEvent', 'pointerup', at);
  send('MouseEvent', 'mouseup', at);
  el.click();
  await pass(500);
  const field = el as HTMLInputElement;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) && !['checkbox', 'radio', 'file'].includes(field.type) && el.isConnected) {
    const text = el.tagName === 'SELECT' ? ((el as unknown as HTMLSelectElement).options[i % ((el as unknown as HTMLSelectElement).options.length || 1)]?.value ?? '') : ['range', 'number'].includes(field.type) ? String(3 + i) : `ab${i}`;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field) as object, 'value')?.set?.call(field, text);
    send('Event', el.tagName === 'SELECT' ? 'change' : 'input');
    await pass(100);
  }
  const key = KEYS[i % KEYS.length];
  const target = document.activeElement && document.activeElement !== document.body ? document.activeElement : el;
  for (const type of ['keydown', 'keyup']) target.dispatchEvent(new KeyboardEvent(type, { key, code: key, bubbles: true, cancelable: true }));
  await pass(500);
}

/** The element Angular puts around a component, which has no box: nobody sees it, and events pass through it. */
const isAround = (el: Element): boolean => (el.hasAttribute('ng-version') || el.tagName.includes('-')) && /display:\s*contents/.test(el.getAttribute('style') ?? '');

/** What a person would see and could use, without the names a framework makes up. */
function look(): string {
  const ids = new Map<string, string>();
  const id = (text: string): string => text.replace(/\b(_r_\w+_|v-[\d-]+|ng-\d+|«\w+»|:r\w+:)|(?<=["\s])c\d+\b/g, (all) => ids.get(all) ?? (ids.set(all, `#${ids.size}`), ids.get(all)!));
  const fields = [...document.body.querySelectorAll<HTMLInputElement>('input, textarea, select')].map((f) => `${f.value}/${f.checked}`).join(' ');
  const focused = document.activeElement === document.body ? 'nothing' : `${document.activeElement?.tagName} ${[...document.body.querySelectorAll('*')].filter((el) => !isAround(el)).indexOf(document.activeElement!)}`;
  // in which order attributes were written says nothing to anyone, and `checked` only says how a field began: whether it is
  // ticked now is among the fields
  const sorted = document.body.cloneNode(true) as HTMLElement;
  for (const el of [...sorted.querySelectorAll('*')]) if (isAround(el)) el.replaceWith(...el.childNodes);
  for (const el of sorted.querySelectorAll('*')) {
    const all = [...el.attributes].map((a) => [a.name, a.value] as const).sort(([a], [b]) => (a < b ? -1 : 1));
    // a fade that ended may leave the opacity every element has, unless a class says another
    const faint = /\bopacity-/.test(el.getAttribute('class') ?? '');
    // in which order classes are written says nothing either
    const seen = (name: string, value: string): string => (name === 'class' ? value.split(/\s+/).sort().join(' ') : name === 'style' && !faint ? value.replace(/(?<![\w-])opacity: 1;\s*/, '').trim() : value);
    for (const [name] of all) el.removeAttribute(name);
    for (const [name, value] of all) if (name !== 'checked' && (name !== 'style' || seen(name, value))) el.setAttribute(name, seen(name, value));
  }
  // nor does anyone see the comments a framework marks places with
  const shown = sorted.innerHTML.replace(/<!--[\s\S]*?-->/g, '');
  return id(`${shown.replace(/></g, '>\n<')}\nfields ${fields}\nfocus ${focused}`);
}

/**
 * An empty page and the same chances as before, while time goes on: a library that moves things keeps its own clock over
 * the whole life of a page script, and would stand still if time went back or a frame it asked for never came.
 */
async function fresh(): Promise<void> {
  await settle();
  const { now } = clock;
  cleanPage();
  clock.now = now;
}

/** Lets everything finish that moves: many small steps, since a library works out each frame from the one before it. */
async function settle(): Promise<void> {
  for (let i = 0; i < 12; i++) await pass(400);
}

describe('teleport over the benchmark: a component that arrived is the one that was there all the time', { skip: NO_PAGE }, () => {
  /** components that look different after use: those where a journey that brought nothing would be found out */
  const told = new Set<string>();
  after(() => {
    if (!ONLY) assert.ok(told.size >= 25, `${told.size} components would show that nothing arrived: ${[...told].join(', ')}`);
  });
  for (const entry of components.filter((c) => !ONLY || ONLY.includes(c.id))) {
    it(entry.id, async (t) => {
      const props = { ...entry.props, ...(entry.children === undefined ? {} : { children: entry.children }) };
      const compare = (name: string, stayed: string, arrived: string): void => {
        if (stayed !== arrived) wrong.push(`${name}: ${firstLine(stayed, arrived)}`);
      };
      const { show, component } = await build(join(PACKAGE_ROOT, 'benchmark', entry.file), FRAMEWORKS, props, entry.export);
      const wrong: string[] = [];
      for (const [from, to] of JOURNEYS) {
        const name = `${from} to ${to}`;
        /** what the other framework shows after each action when it is used all along */
        const looks: string[] = [];
        await fresh();
        const stayed = await show(to);
        for (let i = 0; i <= ACTIONS; i++) {
          if (i) await act(i - 1);
          await settle();
          looks.push(look());
        }
        await stayed.close();
        if (new Set(looks).size > 1) told.add(entry.id);

        const capsules: Capsule[] = [];
        await fresh();
        const here = await show(from);
        for (let i = 0; i <= ACTIONS; i++) {
          if (i) await act(i - 1);
          await settle();
          capsules.push(here.pack());
        }
        await here.close();

        for (const at of [2, 7]) {
          await fresh();
          const arrived = await show(to, capsules[at]);
          await settle();
          compare(`${name} after ${at}`, looks[at]!, look());
          for (let i = at; i < at + 4; i++) await act(i);
          await settle();
          compare(`${name} after ${at}, used on`, looks[at + 4]!, look());
          for (const left of [...capsules[at]!.left, ...arrived.left]) t.diagnostic(`${name} after ${at}: ${left.name}${left.at && ` ${left.at}`} stayed: ${left.why}`);
          await arrived.close();
        }

        // and one that goes beside it all the way, and is never started again
        await fresh();
        const beside = await show(to);
        for (let i = 0; i <= ACTIONS; i++) {
          const stuck = await beside.follow(capsules[i]!);
          await settle();
          compare(`${name}, beside it after ${i}`, looks[i]!.replace(FOCUS, ''), look().replace(FOCUS, ''));
          for (const { name: cell, why } of stuck) t.diagnostic(`${name}, beside it after ${i}: ${cell} did not follow: ${why}`);
        }
        await beside.close();
      }
      const known = NOT_ALIKE[entry.id];
      if (known) {
        assert.ok(wrong.length, `${entry.id} is alike now: take it off the list`);
        assert.deepStrictEqual(wrong.filter((line) => !known.only.test(line)), [], known.why);
        return;
      }
      for (const f of component.frames) for (const s of f.staying) t.diagnostic(`${f.framework}: ${s.owner} ${s.name}: ${s.why}`);
      assert.deepStrictEqual(wrong, []);
    });
  }
});

function firstLine(stayed: string, arrived: string): string {
  const [a, b] = [stayed.split('\n'), arrived.split('\n')];
  const i = a.findIndex((line, n) => line !== b[n]);
  return `line ${i}: ${a[i]?.slice(0, 300)} <> ${b[i]?.slice(0, 300)}`;
}
