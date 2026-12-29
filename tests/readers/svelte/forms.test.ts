import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkForm } from '../../../src/form/check.js';
import { unitText } from '../../../src/form/text.js';
import type { FormNode } from '../../../src/form/types.js';
import { readSvelte } from '../../../src/readers/svelte/index.js';

/**
 * What single pieces of Svelte mean, each as its documentation says it. `has`: lines of the printed form, wherever they
 * stand; `not`: text that must be nowhere in it. The behaviour of all of it together is tested in behaviour.test.ts.
 */
interface Case {
  /** the script of a `<script lang="ts">` */
  code: string;
  view?: string;
  files?: Record<string, string>;
  has?: string[];
  not?: string[];
  trusted?: string[];
}

const CASES: Record<string, Case> = {
  // props
  'props by type, with defaults, another name and a rest': {
    code: `let { size = 2, label, class: name, ...rest }: { size?: number; label: string; class?: string; [x: string]: unknown } = $props();`,
    view: '<p class={name} title={label} {...rest}>{size}</p>',
    has: ['prop size?: number = 2', 'prop label: string', 'prop className?: string', 'rest rest', '<p class={className} title={label} {...rest}>', '{size}'],
  },
  'props of Svelte 4': {
    code: `export let size = 2;\nexport let label: string;\nlet name = '';\nexport { name as class };`,
    view: '<p class={name}>{label}{size}</p>',
    has: ['prop size?', 'prop label: string', 'prop className?'],
  },
  'a prop with bind: that the component writes is a cell which follows it, and tells the parent': {
    code: `let { open = $bindable(false) }: { open?: boolean } = $props();`,
    view: '<button onclick={() => (open = !open)}>{open}</button>',
    has: ['prop open?: boolean = false', 'prop onOpenChange?: (value: boolean) => void', 'cell openNow'],
    trusted: ['svelte-bindable'],
  },
  'an element a parent binds is the ref it gives': {
    code: `let { ref = $bindable(null) }: { ref?: HTMLInputElement | null } = $props();`,
    view: '<input bind:this={ref} />',
    has: ['<input ref={ref} />'],
    not: ['prop ref'],
  },
  'events of the page keep their names, and a prop named like one starts with a capital, as in React': {
    code: `let { onclick, onvaluechange }: { onclick?: () => void; onvaluechange?: (v: string) => void } = $props();`,
    view: '<input {onclick} oninput={(e) => onvaluechange?.(e.currentTarget.value)} />',
    has: ['prop onClick?', 'prop onValuechange?'],
  },
  // state
  'a change inside a list is a write of the whole list': {
    code: `let rows = $state([{ n: 1 }]);`,
    view: '<button onclick={() => rows.push({ n: 2 })} ondblclick={() => (rows[0].n = 5)}>{rows.length}</button>',
    has: ['on:click={() => $write(rows, [...$latest(rows), {', 'on:dblclick={() => $write(rows, Object.assign([...$latest(rows)], {'],
    not: ['rows.push', '.n = 5'],
  },
  'a snapshot is a copy': { code: `let user = $state({ name: 'a' });\nlet kept = $state.raw<object | null>(null);`, view: '<button onclick={() => (kept = $state.snapshot(user))}>{user.name}{kept ? 1 : 0}</button>', has: ['on:click={() => $write(kept, structuredClone(user))}'], not: ['snapshot'] },
  'derived values': { code: 'let n = $state(1);\nconst twice = $derived(n * 2);\nconst sum = $derived.by(() => {\n  let s = 0;\n  for (let i = 0; i < n; i++) s += i;\n  return s;\n});', view: '{twice}{sum}', has: ['derived memo twice = n * 2'], not: ['$derived'] },
  'state of Svelte 4 is what the page or a statement follows': { code: 'let n = 0;\nlet handle = 0;\nfunction go() { n += 1; handle = setTimeout(go, 10); }', view: '<button on:click={go}>{n}</button>', has: ['cell n = 0', 'box handle = 0'] },
  // time
  'effects and when they run': {
    code: `import { onMount } from 'svelte';\nlet n = $state(0);\n$effect(() => { document.title = String(n); });\n$effect.pre(() => { console.log(n); });\nonMount(() => { n = 1; });`,
    view: '{n}',
    has: ['effect before-paint tracked {', 'effect before-update tracked {', 'effect before-paint mount {'],
  },
  'an effect told what to follow': {
    code: `import { untrack } from 'svelte';\nlet a = $state(0);\nlet b = $state(0);\n$effect(() => {\n  a;\n  untrack(() => console.log(b));\n});`,
    view: '<button onclick={() => { a++; b++; }}>x</button>',
    has: ['effect before-paint [a] {'],
    not: ['untrack'],
  },
  'a $: statement that alone gives a variable is a value worked out': { code: 'export let n = 1;\n$: twice = n * 2;\n$: ({ a, b } = { a: twice, b: n });', view: '{twice}{a}{b}', has: ['derived memo twice = n * 2'], not: ['$:'] },
  // the page
  'classes and styles on an element': {
    code: 'let on = $state(false);\nlet w = $state(3);',
    view: `<p class="a {on ? 'b' : ''}" class:c={on} style:width="{w}px" style="color: red" onclick={() => { on = !on; w++; }}>x</p>`,
    has: ["class={$class(`a ${on ? 'b' : ''}`, on && \"c\")}", 'color: "red"', 'width: `${w}px`', '$write(w, $latest(w) + 1);'],
    not: ['class:c', 'style:width'],
  },
  'a snippet is markup where it is shown, and a function where a component is given it': {
    code: `import List from './List.svelte';`,
    view: '{#snippet row(item: string)}<li>{item}</li>{/snippet}\n<ul>{@render row("a")}</ul><List {row} />',
    files: { 'List.svelte': `<script lang="ts">\nimport type { Snippet } from 'svelte';\nlet { row }: { row: Snippet<[item: string]> } = $props();\n</script>\n{@render row('b')}` },
    has: ['<$give name="row" args={["item"]}>', '{"a"}'],
  },
  'two branches that could be taken for one another are told apart by keys': {
    code: `import C from './C.svelte';\nlet a = $state(true);`,
    view: '{#if a}<input name="x" /><C l="A" />{:else}<input name="y" /><C l="B" />{/if}<button onclick={() => (a = !a)}>x</button>',
    files: { 'C.svelte': '<script lang="ts">let { l }: { l: string } = $props();</script><b>{l}</b>' },
    has: ['<$keyed key={"Main-1"}>\n            <input name="x" />', '<$keyed key={"Main-2"}>\n            <C l="A" />', '<$keyed key={"Main-3"}>\n            <input name="y" />', '<$keyed key={"Main-4"}>\n            <C l="B" />'],
  },
  'branches of different kinds need none': { code: 'let a = $state(true);', view: '{#if a}<p>a</p>{:else}<b>b</b>{/if}<button onclick={() => (a = !a)}>x</button>', has: ['<p>'], not: ['$keyed'] },
  'a text written as code is that text': { code: `const a = 1;`, view: `<p>{'{'}a{' '}{"it's"}</p>`, has: ['{"{a"}\n      {" "}\n      {"it\'s"}'] },
  'a list written in the markup for a component is made again on every draw, which is said': {
    code: `import C from './C.svelte';`,
    view: `<C list={['a']} />`,
    files: { 'C.svelte': '<script lang="ts">let { list }: { list: string[] } = $props();</script><b>{list.length}</b>' },
    trusted: ['svelte-made-again'],
  },
  'an effect that goes through a list runs for more changes than in Svelte, which is said': {
    code: `let rows = $state([{ n: 1, done: false }]);\n$effect(() => { console.log(rows.map((r) => r.n)); });`,
    view: '<button onclick={() => (rows[0].done = true)}>{rows.length}</button>',
    trusted: ['svelte-effect-through'],
  },
  'a default with a cast in front of it': { code: `let { items = [1] as unknown as number[] }: { items?: number[] } = $props();`, view: '{items.length}', has: ['prop items?: number[] = defaultItems'] },
  'a default that makes a list is made once, beside the component': { code: `let { items = ['a'], pick = () => {} }: { items?: string[]; pick?: () => void } = $props();`, view: '<button onclick={pick}>{items.length}</button>', has: [`const defaultItems: string[] = ['a'];`, 'prop items?: string[] = defaultItems', 'prop pick?: () => void = defaultPick'] },
  'a default that uses the script is worked out in it': {
    code: `const uid = $props.id();\nlet { id = uid, n = Math.random() }: { id?: string; n?: number } = $props();`,
    view: '<p {id}>{n}</p>',
    has: ['derived idShown = id === undefined ? uid : id', 'derived memo defaultN = Math.random()', 'derived nShown = n === undefined ? defaultN : n', '<p id={idShown}>'],
  },
  'a cleanup keeps what its effect was run for, and in a box what it was not': {
    code: `let { left }: { left: (a: string, b: string) => void } = $props();\nlet room = $state('a');\nlet mood = $state('b');\n$effect(() => {\n  console.log(room);\n  return () => left(room, mood);\n});`,
    view: '<button onclick={() => { room += 1; mood += 1; }}>{room}{mood}</button>',
    has: ['const roomThen = room;', 'return () => left(roomThen, moodBefore.current);', 'box moodBefore = mood', 'moodBefore.current = mood;'],
  },
  'an effect that gives back what a call does: only a function is a cleanup, and the call runs with the effect': {
    code: `let { room, start }: { room: string; start: (room: string) => unknown } = $props();\nfunction note(x: string) { console.log(x); }\n$effect(() => start(room));\n$effect(() => note(room));`,
    view: '{room}',
    has: ['const stop = start(room);', 'return typeof stop === "function" ? stop : undefined;', 'effect before-paint tracked {\n    note(room);\n  }'],
    not: ['roomBefore', 'return note'],
  },
  'an effect that hands on a function of the parent, which has to be the same one at every draw': {
    code: `let { say, room }: { say: (x: string) => void; room: string } = $props();\nfunction listen(f: (x: string) => void, x: string) { f(x); }\n$effect(() => listen(say, room));`,
    view: '{room}',
    has: ['listen(say, room);'],
    trusted: ['svelte-effect-function'],
  },
  'a condition, a list with a key and what stands for an empty one': {
    code: 'let rows = $state<{ id: number }[]>([]);',
    view: '{#each rows as { id }, i (id)}<li>{i}{id}</li>{:else}<li>none</li>{/each}<button onclick={() => (rows = [{ id: 1 }])}>x</button>',
    has: ['rows.length === 0'],
  },
  'a class with state is a function that keeps the same state': {
    code: `class Counter {\n  count = $state(0);\n  #seen = 0;\n  double = $derived(this.count * 2);\n  constructor(count: number) { this.count = count; }\n  add = () => { this.count += 1; this.#seen++; };\n}\nconst counter = new Counter(3);`,
    view: '<button onclick={counter.add}>{counter.count} {counter.double}</button>',
    has: ['Counter(3)', 'double'],
    not: ['new Counter', 'class Counter', 'this.'],
  },
  'an attachment whose element has the name of some state follows nothing': {
    code: 'let box = $state(0);\nconst fit = (box: HTMLElement) => { box.title = "a"; };',
    view: '<p {@attach fit}>{box}</p><button onclick={() => box++}>x</button>',
  },
  'a function of a package that is no part of Svelte is taken to be an ordinary one': {
    code: `import clsx from 'clsx';\nlet { tone = 'a' }: { tone?: string } = $props();\nconst first = clsx('b', 'c');`,
    view: '<p class={clsx(tone, first)}>x</p>',
    has: ["clsx('b', 'c')"],
    trusted: ['svelte-package-call'],
  },
  'the head and the window': {
    code: 'let y = $state(0);',
    view: '<svelte:head><meta name="a" content="b" /></svelte:head><svelte:window onscroll={() => (y = window.scrollY)} /><p>{y}</p>',
    has: ['document.head'],
  },
};

for (const [what, c] of Object.entries(CASES)) {
  test(what, () => {
    const code = `<script lang="ts">\n${c.code}\n</script>\n${c.view ?? '<p>x</p>'}`;
    const unit = readSvelte({ file: 'Main.svelte', code, files: new Map(Object.entries({ 'Main.svelte': code, ...c.files })) });
    assert.deepEqual(unit.unread, []);
    assert.deepEqual(checkForm(unit), []);
    const text = unitText(unit);
    for (const line of c.has ?? []) assert.ok(text.includes(line), `${line}\nis not in\n${text}`);
    for (const line of c.not ?? []) assert.ok(!text.includes(line), `${line}\nis in\n${text}`);
    for (const known of c.trusted ?? []) assert.ok(unit.trusted?.some((x) => x.code === known), `${known} is not among what was taken on trust`);
  });
}

test('the options of a file: its scoped style and its module script', () => {
  const code = `<script module>\nexport const SIZES = ['s', 'm'];\n</script>\n<script>\nlet { size = 's' } = $props();\n</script>\n<p class={size}>{SIZES.length}</p>\n<style>\np { color: red }\n</style>`;
  const unit = readSvelte({ file: 'A.svelte', code, files: new Map([['A.svelte', code]]) });
  assert.deepEqual(unit.unread, []);
  assert.deepEqual(unit.styles.map((s) => [s.css.trim(), s.scoped]), [['p { color: red }', true]]);
  assert.equal(unit.module.length, 1);
});

test('a prop that is a snippet or a text keeps its type, and says of each place which of the two it shows', () => {
  const read = (type: string): { type: string; shown: (boolean | undefined)[] } => {
    const code = `<script lang="ts">\nimport type { Snippet } from 'svelte';\nlet { title }: { title?: ${type} } = $props();\n</script>\n<h2>{#if typeof title === 'function'}{@render title()}{:else}{title}{/if}</h2>`;
    const [c] = readSvelte({ file: 'A.svelte', code, files: new Map() }).components;
    const shown: (boolean | undefined)[] = [];
    const look = (n: FormNode): void => {
      if (n.kind === 'slot') shown.push(n.called);
      if (n.kind === 'when') n.branches.forEach((b) => b.children.forEach(look));
      if ('children' in n) n.children.forEach(look);
    };
    look(c!.view);
    return { type: c!.props[0]!.type?.type ?? 'none', shown };
  };
  assert.deepEqual(read('Snippet | string'), { type: 'TSUnionType', shown: [true, undefined] });
  // all that React can show has React's name in the form
  assert.deepEqual(read('Snippet | string | number | boolean | null'), { type: 'TSTypeReference', shown: [true, undefined] });
  assert.deepEqual(read('Snippet | null'), { type: 'none', shown: [undefined, undefined] });
});
