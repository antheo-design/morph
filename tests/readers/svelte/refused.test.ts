import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { At } from '../../../src/form/types.js';
import { readSvelte } from '../../../src/readers/svelte/index.js';

/**
 * What has no exact place in the form is reported where it stands and never read as something close to it. Each case
 * says what is reported and which piece of the file the report points at.
 */
interface Refusal {
  /** the whole `Main.svelte` */
  code: string;
  files?: Record<string, string>;
  /** the code of the report, and the source it covers */
  lost: Record<string, string>;
}

const script = (code: string, view = ''): string => `<script>\n${code}\n</script>\n${view}`;

const CASES: Record<string, Refusal> = {
  // state
  'an object with state made while the code runs': {
    code: script(`import { Todo } from './todo.svelte.js';\nlet list = $state.raw([]);`, '<button onclick={() => (list = [...list, new Todo()])}>{list.length}</button>'),
    files: { 'todo.svelte.js': 'export class Todo { done = $state(false); }' },
    lost: { 'svelte-class-place': 'new Todo()' },
  },
  'an object with state from a function of its own class': {
    code: script(`import { Todo } from './todo.svelte.js';\nconst todo = Todo.create();`, '<p>{todo.done}</p>'),
    files: { 'todo.svelte.js': 'export class Todo { static create() { return new Todo(); } done = $state(false); }' },
    lost: { 'svelte-class': 'Todo.create()' },
  },
  'a class that sets something up without a rune of its own': {
    code: script(`import { Page } from './page.svelte.js';\nconst page = new Page();`, '<p>{page.name}</p>'),
    files: { 'page.svelte.js': `import { watch } from 'runed';\nclass Title { constructor() { watch(() => 1, () => {}); } }\nexport class Page { title = new Title(); name = 'a'; }` },
    lost: { 'svelte-class': 'page = new Page()' },
  },
  'state a package keeps': {
    code: script(`import { Debounced } from 'runed';\nlet query = $state('');\nconst later = new Debounced(() => query, 200);`, '<input bind:value={query} />{later.current}'),
    lost: { 'svelte-package-state': 'new Debounced(() => query, 200)' },
  },
  'a context a package keeps, made in another file': {
    code: script(`import { Tabs } from './tabs.js';\nconst tabs = Tabs.get();`, '<p>{tabs}</p>'),
    files: { 'tabs.js': `import { Context } from 'runed';\nexport const Tabs = new Context('tabs');` },
    lost: { 'svelte-package-state': 'Tabs.get()' },
  },
  'the page SvelteKit tells of': { code: script(`import { page } from '$app/state';`, '<p>{page.url.pathname}</p>'), lost: { 'svelte-package-state': 'page.url.pathname' } },
  'state outside any component': {
    code: script(`import { cart } from './cart.svelte.js';`, '<p>{cart.items.length}</p>'),
    files: { 'cart.svelte.js': 'export const cart = $state({ items: [] });' },
    lost: {},
  },
  'a Set in $state, which Svelte does not look into': { code: script('let picked = $state(new Set());', '<button onclick={() => picked.add(1)}>{picked.size}</button>'), lost: { 'svelte-silent-change': 'picked.add(1)' } },
  'a change inside a derived value': { code: script('let base = $state([1]);\nlet made = $derived({ list: base });', '<button onclick={() => made.list.push(2)}>{base.length}</button>'), lost: { 'svelte-silent-change': 'made.list.push(2)' } },
  'a date in $state, which Svelte does not look into': { code: script('let day = $state(new Date(0));\nlet n = $state(0);', '<button onclick={() => day.setFullYear(2000)}>{day.getFullYear()} {n}</button><button onclick={() => n++}>n</button>'), lost: { 'svelte-silent-change': 'day.setFullYear(2000)' } },
  'state compared with an object of the file, which it never is': {
    code: script(`const TABS = [{ id: 'a' }, { id: 'b' }];\nlet active = $state(TABS[0]);`, '{#each TABS as tab}<button aria-selected={active === tab} onclick={() => (active = tab)}>{tab.id}</button>{/each}'),
    lost: { 'svelte-state-identity': 'active === tab' },
  },
  'an object of the file looked for in a list of the state': {
    code: script(`const a = { id: 1 };\nlet items = $state([a]);\nfunction toggle(x) { if (items.includes(x)) items = []; else items.push(x); }`, '<button onclick={() => toggle(a)}>{items.length}</button>'),
    lost: { 'svelte-state-identity': 'items.includes(x)' },
  },
  'an effect that only names a list which is changed from inside': {
    code: script(`let { ondirty } = $props();\nlet items = $state(['a']);\n$effect(() => { items; ondirty?.(); });`, `<button onclick={() => items.push('b')}>{items.length}</button>`),
    lost: { 'svelte-effect-shallow': '$effect(() => { items; ondirty?.(); })' },
  },
  'a cleanup that calls a function which reads what changes': {
    code: script(`let { onleave } = $props();\nlet room = $state('a');\nconst leave = () => onleave?.(room);\n$effect(() => { room; return () => leave(); });`, `<button onclick={() => (room += 'b')}>{room}</button>`),
    lost: { 'svelte-effect-cleanup': '$effect(() => { room; return () => leave(); })' },
  },
  'markup of Svelte 4 that calls a function which reads what changes': {
    code: script('let from = 1;\nconst shown = () => [1, 2].filter((n) => n >= from);', '<p>{shown().length}</p><button on:click={() => (from += 1)}>{from}</button>'),
    lost: { 'svelte-function-reads': 'shown().length' },
  },
  'a class directive for a name that code gives as well': { code: script('let on = $state(false);', `<p class={on ? 'a' : 'on'} class:on>x</p>`), lost: { 'svelte-class-off': `class={on ? 'a' : 'on'}` } },
  'an object the parent has, changed from inside': { code: script('let { user } = $props();', '<button onclick={() => (user.name = "b")}>{user.name}</button>'), lost: { 'svelte-prop-changed': 'user.name = "b"' } },
  'a plain variable that changes and is shown': { code: script('let n = 0;\nlet other = $state(0);', '<button onclick={() => { n++; other++; }}>{n} {other}</button>'), lost: { 'svelte-let-in-template': 'n = 0' } },
  'a list changed in Svelte 4 that nobody says': { code: script('let list = [1];', '<button on:click={() => list.push(2)}>{list.length}</button>'), lost: { 'svelte-silent-change': 'list.push(2)' } },
  'a list whose change is said after a wait': {
    code: script('let list = [1];\nasync function add() { list.push(2); await null; list = list; }', '<button on:click={add}>{list.length}</button>'),
    lost: { 'svelte-silent-change': 'list.push(2)' },
  },
  // time and order
  'a script that waits': { code: script('const data = await fetch("/a");', '<p>{data.status}</p>'), lost: { 'svelte-async-script': 'data = await fetch("/a")' } },
  'an effect that lives on its own': { code: script('const stop = $effect.root(() => {});', '<button onclick={stop}>x</button>'), lost: { 'svelte-rune': 'stop = $effect.root(() => {})' } },
  'a value kept out of what an effect follows, beside one read under a condition': {
    code: script(`import { untrack } from 'svelte';\nlet a = $state(0);\nlet b = $state(0);\nlet on = $state(false);\n$effect(() => { if (on) console.log(a, untrack(() => b)); });`, '<button onclick={() => { a++; b++; on = !on; }}>{a}</button>'),
    lost: { 'svelte-untrack': 'untrack(() => b)' },
  },
  'a $: statement that adds to its own value': { code: script('let n = 0;\nlet sum = 0;\n$: sum += n;', '<button on:click={() => n++}>{sum}</button>'), lost: { 'svelte-reactive-self': '$: sum += n;' } },
  'a $: statement that changes what one above it has read': {
    code: script('let left = 2;\nlet on = true;\n$: label = on ? left : "off";\n$: if (left < 1) stop();\nfunction stop() { on = false; }', '<button on:click={() => left--}>{label}</button>'),
    lost: { 'svelte-reactive-order': '$: if (left < 1) stop();' },
  },
  // the page
  'a transition of Svelte': { code: script(`import { fade } from 'svelte/transition';\nlet on = $state(true);`, '{#if on}<p transition:fade>a</p>{/if}<button onclick={() => (on = !on)}>b</button>'), lost: { 'svelte-transition': 'transition:fade' } },
  'rows that move to their places': { code: script(`import { flip } from 'svelte/animate';\nlet rows = $state([1, 2]);`, '{#each rows as r (r)}<p animate:flip>{r}</p>{/each}<button onclick={() => rows.reverse()}>b</button>'), lost: { 'svelte-animate': 'animate:flip' } },
  'a boundary for what fails': { code: '<svelte:boundary><p>a</p></svelte:boundary>', lost: { 'svelte-boundary': '<svelte:boundary><p>a</p></svelte:boundary>' } },
  'a style that wins over the style sheet': { code: '<p style:color|important="red">a</p>', lost: { 'svelte-style-important': 'style:color|important="red"' } },
  'a custom property on a component': { code: script(`import C from './C.svelte';`, '<C --tone="red" />'), files: { 'C.svelte': '<p>c</p>' }, lost: { 'svelte-css-prop': '--tone="red"' } },
  'an element a person writes in': { code: script('let html = $state("a");', '<div contenteditable="true" bind:innerHTML={html}></div>{html}'), lost: { 'svelte-bind-content': 'bind:innerHTML={html}' } },
  'a listener inside an object that is spread': { code: script('let n = $state(0);\nconst more = { onclick: () => n++ };', '<button {...more}>{n}</button>'), lost: { 'svelte-spread-listener': '{...more}' } },
  'an attachment that follows state': { code: script('let color = $state("red");\nconst paint = (node) => { node.style.color = color; };', '<p {@attach paint}>a</p><button onclick={() => (color = "blue")}>b</button>'), lost: { 'svelte-attach-follows': '{@attach paint}' } },
  'the props handed on as one object': { code: script('let props = $props();\nconst size = Object.keys(props).length;', '<p>{size}</p>'), lost: { 'svelte-props-whole': 'props = $props()' } },
  'a component that is an element of the browser too': { code: '<svelte:options customElement="my-box" />\n<p>a</p>', lost: { 'svelte-custom-element': '<svelte:options customElement="my-box" />' } },
};

const covered = (code: string, at: At): string => {
  const lines = code.split('\n').slice(at.line - 1, at.endLine);
  lines[lines.length - 1] = lines.at(-1)!.slice(0, at.endColumn);
  return lines.join('\n').slice(at.column);
};

for (const [what, { code, files = {}, lost }] of Object.entries(CASES)) {
  test(`${what} is reported where it stands`, () => {
    const all = new Map(Object.entries({ 'Main.svelte': code, ...files }));
    const unit = readSvelte({ file: 'Main.svelte', code, files: all });
    const found = Object.fromEntries(unit.unread.map((u) => [u.code, covered(code, u.at)]));
    if (Object.keys(lost).length) return assert.deepEqual(found, lost);
    // what is wrong stands in the other file
    const others = [...all].filter(([file]) => file !== 'Main.svelte').flatMap(([file, text]) => readSvelte({ file, code: text, files: all }).unread.map((u) => u.code));
    assert.deepEqual(others, ['svelte-shared-state']);
  });
}

test('a file Svelte cannot parse is one report, at the place Svelte names', () => {
  const { unread, components } = readSvelte({ file: 'A.svelte', code: '<p>{#if a}</p>', files: new Map() });
  assert.deepEqual(components, []);
  assert.deepEqual(unread.map((u) => u.code), ['svelte-syntax']);
});

/** A class with state is read as a function with runes; what no function can say keeps it a class, and the report says what that is. */
const CLASSES: Record<string, string> = {
  'it extends another class': 'class Base {}\nexport class Todo extends Base { done = $state(false); }',
  'it has static members': 'export class Todo { static made = 0; done = $state(false); }',
  '`this` is handed on as a whole': 'const all = [];\nexport class Todo { done = $state(false); constructor() { all.push(this); } }',
  'a function inside it has a `this` of its own': 'export class Todo { done = $state(false); flip() { return function () { this.done = true; }; } }',
  'the method flip is handed on without the object it belongs to': 'export class Todo { done = $state(false); later = () => setTimeout(this.flip); flip() { this.done = true; } }',
  'a member has a name that is worked out': 'const key = "flip";\nexport class Todo { done = $state(false); [key]() { this.done = true; } }',
  'its constructor returns early': 'export class Todo { done = $state(false); constructor(done) { if (!done) return; this.done = done; } }',
  'its constructor declares fields in its parameters': 'export class Todo { done = $state(false); constructor(private name: string) {} }',
  'size is no member that is written in it': 'export class Todo { done = $state(false); grow() { this.size = 1; } }',
};

for (const [why, code] of Object.entries(CLASSES)) {
  test(`a class stays a class: ${why}`, () => {
    const main = script(`import { Todo } from './todo.svelte';\nconst todo = new Todo();`, '<p>{todo.done}</p>');
    const files = new Map(Object.entries({ 'Main.svelte': main, 'todo.svelte.ts': code }));
    const { unread } = readSvelte({ file: 'Main.svelte', code: main, files });
    assert.deepEqual(unread.map((u) => [u.code, covered(main, u.at)]), [['svelte-class', 'todo = new Todo()']]);
    assert.ok(unread[0]!.message.includes(why), unread[0]!.message);
    assert.deepEqual(readSvelte({ file: 'todo.svelte.ts', code, files }).unread.map((u) => u.code), ['svelte-class']);
  });
}

/** A function that puts a fallback around `createContext` is known by all that it does; one that does anything more stays unread. */
const MAKERS: Record<string, [body: string, isContext: boolean]> = {
  'it gives its fallback': ['const [get, set, has] = createContext();\n  return { set, get: () => (has() ? get() : () => fallback) };', true],
  'it gives something else than its fallback': ["const [get, set, has] = createContext();\n  return { set, get: () => (has() ? get() : () => fallback + '!') };", false],
  'it asks the wrong way round': ['const [get, set, has] = createContext();\n  return { set, get: () => (has() ? () => fallback : get()) };', false],
  'it does something else as well': ['const [get, set, has] = createContext();\n  console.log(fallback);\n  return { set, get: () => (has() ? get() : () => fallback) };', false],
};

for (const [what, [body, isContext]] of Object.entries(MAKERS)) {
  test(`a function that makes a context: ${what}`, () => {
    const code = `import { createContext } from 'svelte';\nfunction made(fallback) {\n  ${body}\n}\nexport const Tone = made('plain');`;
    const { contexts, unread } = readSvelte({ file: 'tone.js', code, files: new Map([['tone.js', code]]) });
    assert.deepEqual(contexts.map((c) => c.name), isContext ? ['Tone'] : []);
    assert.equal(unread.length > 0, !isContext, JSON.stringify(unread));
  });
}
