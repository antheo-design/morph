import type { FormSource } from '../../src/form/types.js';
import type { RuleName } from '../../src/proof/rules.js';

/** Two components, React and the other one. */
export interface Two {
  react: string;
  output: string;
  source?: FormSource;
}
/** A pair the rule makes the same, and one that looks like it and is not. */
export interface RulePair { same: Two; alike: Two }

/** One component with something of everything; the last button writes its state, so none of it stands still. */
const HEAD = `
  import { cn } from './cn'
  component C({ n, label, on, items, onChange }: { n: number; label?: string; on: boolean; items: { id: string; name: string }[]; onChange?: (v: unknown) => void })
  cell count = 0
  cell open = false
  cell text = ''
  element root
  box timer = null`;
const LAST = '<button on:click={() => { $write(count, $latest(count) + 1); $write(open, !$latest(open)); $write(text, items[0].id); clearTimeout(timer.current); root.current?.focus() }}>last</button>';

/** Parts before the view, then what the view shows besides the button. */
const whole = (parts: string, view: string): string => `${HEAD}\n${parts}\n  view <div>${view}${LAST}</div>`;
const shows = (react: string, output: string, source?: FormSource): Two => ({ react: whole('', react), output: whole('', output), ...(source && { source }) });
const attr = (react: string, output: string): Two => shows(`<i ${react}/>`, `<i ${output}/>`);
const data = (react: string, output: string): Two => attr(`data-x={${react}}`, `data-x={${output}}`);
const click = (react: string, output: string): Two => shows(`<b on:click={${react}}>x</b>`, `<b on:click={${output}}>x</b>`);
const parts = (react: string, output: string, view = '<i/>', other = view): Two => ({ react: whole(react, view), output: whole(output, other) });
/** The pair with something its frame has taken out. */
const without = ({ react, output }: Two, text: string): Two => ({ react: react.replace(text, ''), output: output.replace(text, '') });
const lines = (...all: string[]): string => all.map((l) => `  ${l}`).join('\n');
const LISTEN = (deps: string, start = "const f = () => $write(open, true); window.addEventListener('online', f)", stop = "window.removeEventListener('online', f)"): string => lines(`effect after ${deps} { ${start}; return () => ${stop} }`);

/** The component with one more prop, that has a default. */
const tagged = (component: string, fallback: string): string => component.replace('{ n, label,', `{ n, tags = ${fallback}, label,`).replace('{ n: number;', '{ n: number; tags?: string[];');
/** The component with code of the file beside it. */
const beside = (component: string, code: string): string => `  module ${code}\n${component}`;

/** What a hook gives, taken apart and whole. */
const TOGGLE: [string, string] = [lines("import { useOpen } from './open'", 'hook { toggle } = useOpen()'), lines("import { useOpen } from './open'", 'hook o = useOpen()')];

/** A hook that gives a value and a function, whole in Svelte: what stands after `const` there is worked out once. */
const TAKEN = (...once: string[]): Two => {
  const hook = '  hook-def useSwitch()\n  cell up = false\n  function flip = (to) => { $write(up, to) }\n  returns [up, flip]\n';
  const view = '<b data-up={up} on:click={() => flip(!up)}>x</b>';
  return { react: hook + whole('  hook [up, flip] = useSwitch()', view), output: hook + whole(lines('hook o = useSwitch()', ...once), view), source: 'svelte' };
};

/** A handler that asks a helper of the file and then uses a prop, which Svelte reads from the parent at that moment. */
const HELPED = (helper: string): Two => {
  const code = lines("import { tell } from './tell'", `module function near(x) { ${helper} }`);
  return { ...parts(code, code, '<b on:click={() => { const next = near(count); $write(count, next); onChange?.(next) }}>x</b>'), source: 'svelte' };
};

/** An effect that asks for something and leaves the answer alone once it is over; the same code on both sides. */
const UNLESS = (stop: string, then: string): [string, string] => {
  const code = lines(`effect after [n, onChange] { let stopped = false; fetch('/x').then(() => { ${then} }); return () => { ${stop} } }`);
  return [code, code];
};

/** A context with a function that gives what it was given on one side only, what its type says of that, and what a child does with it. */
const GIVES = (type: string, child: string): Two => {
  const context = `  context Pick: { put: (v: string) => ${type} } = null\n  private component Dot({ size }: { size: number })\n  uses pick = Pick\n  view ${child}\n`;
  const side = (put: string): string => context + whole(`  provide Pick = { put: ${put} }`, '<Dot size={n}/>');
  return { react: side('(v) => {}'), output: side('(v) => v') };
};

/** An effect whose callback starts itself again. */
const TICKS = (...again: [string, string]): [string, string] =>
  again.map((start) => lines(`effect after [n, onChange] { let t; const go = () => { onChange?.(n); ${start} }; go(); return () => clearTimeout(t) }`)) as [string, string];

/** An effect whose callback calls the function that made it, which makes the next one. */
const REARMS = (...again: [string, string]): [string, string] =>
  again.map((next) => lines(`effect after [n] { let t; const arm = (x) => { t = setTimeout(() => { $write(count, x); ${next} }, 50) }; arm(n); return () => clearTimeout(t) }`)) as [string, string];

/** React shows a prop of any kind; the other side is given markup or a text under the same name, and asks which it is. */
const titled = (shown: string): RulePair['same'] => ({
  react: '  component C({ title }: { title?: ReactNode })\n  view <h2>{title}</h2>',
  output: `  component C({ title }: { title?: ReactNode | string | number | boolean | null })\n  view <h2>${shown}</h2>`,
});

export const PAIRS: Record<RuleName, RulePair> = {
  // ---- values ----
  'constants-worked-out': { same: data('`${2 * 3}`', "'6'"), alike: data('`${2 * 3}`', "'5'") },
  'text-is-glued': { same: data('`${n}${count}x`', "'' + n + count + 'x'"), alike: data('`${n}${count}x`', "n + count + 'x'") },
  'and-or-as-choice': { same: data('on && label', 'on ? label : on'), alike: data('on && label', 'on ? label : undefined') },
  'test-only-asks-truthy': { same: data("!!label ? 'a' : 'b'", "label ? 'a' : 'b'"), alike: data('!!label', 'label') },
  'same-either-way': { same: data('on ? label : label', 'label'), alike: data('items[n].name ? label : label', 'label') },
  'optional-chain-as-choice': { same: data('label?.length', 'label == null ? undefined : label.length'), alike: data('label?.length', 'label.length') },
  'equality-has-no-order': { same: data("n === count ? 'a' : 'b'", "count === n ? 'a' : 'b'"), alike: data("label === text ? 'a' : 'b'", "text == label ? 'a' : 'b'") },
  'greater-is-less-turned': { same: data("n > count ? 'a' : 'b'", "count < n ? 'a' : 'b'"), alike: data("n > count ? 'a' : 'b'", "!(n <= count) ? 'a' : 'b'") },
  'typeof-undefined': { same: data("typeof label === 'undefined' ? 'a' : 'b'", "label === undefined ? 'a' : 'b'"), alike: data("typeof label === 'undefined' ? 'a' : 'b'", "label == null ? 'a' : 'b'") },
  'spread-of-a-literal': { same: click('() => onChange?.([...[1, n], 2])', '() => onChange?.([1, n, 2])'), alike: click('() => onChange?.([...items])', '() => onChange?.(items)') },
  'member-of-a-literal': { same: data("{ a: label, b: 'y' }['a']", 'label'), alike: data("{ a: label, ...items[0] }['a']", 'label') },
  'taken-apart': {
    same: click("() => { const { id = 'x' } = items[0]; onChange?.(id) }", "() => { const first = items[0].id; onChange?.(first === undefined ? 'x' : first) }"),
    alike: click("() => { const { id = 'x' } = items[0]; onChange?.(id) }", "() => { onChange?.(items[0].id ?? 'x') }"),
  },
  'known-on-this-path': { same: click("() => { if (label === 'a') onChange?.(label) }", "() => { if (label === 'a') onChange?.('a') }"), alike: click('() => { if (label) onChange?.(label) }', "() => { if (label) onChange?.('a') }") },
  'case-by-case': { same: data("on ? (open ? 'a' : 'b') : 'c'", "open ? (on ? 'a' : 'c') : (on ? 'b' : 'c')"), alike: data("on ? (open ? 'a' : 'b') : 'c'", "open ? (on ? 'a' : 'c') : 'b'") },
  'own-copy-changed-in-place': { same: click('() => { const c = [...items]; c.push(n); onChange?.(c) }', '() => onChange?.([...items, n])'), alike: click('() => { const c = items; c.push(n); onChange?.(c) }', '() => onChange?.([...items, n])') },
  'set-has-what-was-added': {
    same: click('() => { const c = new Set(items); c.add(n); if (c.has(n)) onChange?.(n) }', '() => onChange?.(n)'),
    alike: click('() => { const c = new Set(items); c.add(n); if (c.has(count)) onChange?.(n) }', '() => onChange?.(n)'),
  },
  'constant-by-value': { same: parts('  module const MAX = 3', '', '<i data-x={MAX}/>', '<i data-x={3}/>'), alike: parts('  module const MAX = 3', '', '<i data-x={MAX}/>', '<i data-x={4}/>') },

  // ---- running code ----
  'a-changed-object-is-one-object': {
    same: click('() => { const a = { n: 0 }; const set = (x) => { x.n = n }; set(a); onChange?.(a) }', '() => { const a = { n: 0 }; const b = a; b.n = n; onChange?.(a) }'),
    alike: click('() => { const a = { n: 0 }; const set = (x) => { x.n = n }; set(a); onChange?.(a) }', '() => { const a = { n: 0 }; const b = a; b.n = n; onChange?.({ n: 0 }) }'),
  },
  'last-write-counts': {
    same: click('() => { $write(count, 1); $write(count, n) }', '() => { $write(count, n) }'),
    alike: parts('  expose { now: () => $latest(count) }', '  expose { now: () => $latest(count) }', '<b on:click={() => { $write(count, n); onChange?.(n) }}>x</b>', '<b on:click={() => { onChange?.(n); $write(count, n) }}>x</b>'),
  },
  'nothing-newer-was-read': { same: click('() => { onChange?.(count) }', '() => { onChange?.(count) }'), alike: click('() => { $write(count, n); onChange?.(count) }', '() => { $write(count, n); onChange?.(count) }') },
  'latest-value-chains': {
    same: click('() => { $write(count, $latest(count) + 1); $write(count, $latest(count) + 1) }', '() => { $write(count, count + 1); $write(count, count + 1) }'),
    alike: click('() => { $write(count, count + 1); $write(count, count + 1) }', '() => { $write(count, count + 1); $write(count, count + 1) }'),
  },
  'dispatch-runs-the-reducer': {
    same: parts('  reducer total, dispatch = (s, a) => s + a, 0', '  cell total = 0', '<b on:click={() => dispatch(n)}>{total}</b>', '<b on:click={() => $write(total, total + n)}>{total}</b>'),
    alike: parts('  reducer total, dispatch = (s, a) => s + a, 0', '  cell total = 0', '<b on:click={() => dispatch(n)}>{total}</b>', '<b on:click={() => $write(total, n)}>{total}</b>'),
  },
  'helper-only-works-out': { same: HELPED('return Math.min(9, x)'), alike: HELPED('tell(x); return x') },
  'reducers-only-give': {
    same: parts("  import { reduce } from './reduce'\n  reducer total, dispatch = reduce, 0", "  import { reduce } from './reduce'\n  cell total = 0", '<b on:click={() => dispatch(n)}>{total}</b>', '<b on:click={() => { reduce(total, 1); $write(total, reduce(total, n)) }}>{total}</b>'),
    alike: parts("  import { reduce } from './reduce'\n  cell total = 0", "  import { reduce } from './reduce'\n  cell total = 0", '<b on:click={() => $write(total, reduce(total, n))}>{total}</b>', '<b on:click={() => { reduce(total, 1); $write(total, reduce(total, n)) }}>{total}</b>'),
  },
  'no-delay-is-zero': { same: click('() => { setTimeout(() => $write(open, true)) }', '() => { setTimeout(() => $write(open, true), 0) }'), alike: click('() => { setTimeout(() => $write(open, true)) }', '() => { setTimeout(() => $write(open, true), 1) }') },
  'window-is-global': {
    same: click('() => { window.setTimeout(() => $write(open, true), 5) }', '() => { setTimeout(() => $write(open, true), 5) }'),
    alike: parts('', "  import { setTimeout } from './timers'", '<b on:click={() => { window.setTimeout(() => $write(open, true), 5) }}>x</b>', '<b on:click={() => { setTimeout(() => $write(open, true), 5) }}>x</b>'),
  },
  'for-each-is-a-loop': {
    same: click('() => { items.forEach((i) => { onChange?.(i) }) }', '() => { for (const i of items) onChange?.(i) }'),
    alike: click('() => { items.forEach((i) => { if (i.id) return; onChange?.(i) }) }', '() => { for (const i of items) { if (i.id) return; onChange?.(i) } }'),
  },
  'one-round-of-a-loop': {
    same: click('() => { for (let i = 0; i < n; i++) onChange?.(i) }', '() => { let k = 0; while (k < n) { onChange?.(k); k++ } }'),
    alike: click('() => { for (let i = 0; i < n; i++) onChange?.(i) }', '() => { let k = 1; while (k < n) { onChange?.(k); k++ } }'),
  },
  'same-code': {
    same: click('() => { all: for (const a of items) { for (const b of items) { if (a === b) continue all; onChange?.(b) } } }', '() => { all: for (const x of items) { for (const y of items) { if (x === y) continue all; onChange?.(y) } } }'),
    alike: click('() => { all: for (const a of items) { for (const b of items) { if (a === b) continue all; $write(count, count + 1) } } }', '() => { all: for (const a of items) { for (const b of items) { if (a === b) continue all; $write(count, count + 1) } } }'),
  },
  'starts-itself-again': {
    same: parts(...REARMS('arm(x)', 'arm(x)'), '<b>{count}</b>'),
    // the first round is the same, the second one is not
    alike: parts(...REARMS('arm(x)', 'arm(x + 1)'), '<b>{count}</b>'),
  },
  'called-in-place': {
    same: parts('  function add = () => onChange?.(n)', '', '<b on:click={add}>x</b>', '<b on:click={() => { onChange?.(n) }}>x</b>'),
    alike: parts('  function add = (v) => onChange?.(v)', '  function add = (v) => onChange?.(v)', '<b on:click={add}>x</b>', '<b on:click={() => add()}>x</b>'),
  },
  'started-last-is-in-place': {
    same: parts('  function save = async () => { $write(count, 7); await fetch("/a"); $write(count, 1) }', '  function save = async (v) => { $write(count, v); await fetch("/a"); $write(count, 1) }', '<b on:click={() => { setTimeout(save, 50) }}>{count}</b>', '<b on:click={() => { setTimeout(() => save(7), 50) }}>{count}</b>'),
    alike: parts('  function save = async () => { await fetch("/a"); $write(count, 7); $write(count, 1) }', '  function save = async (v) => { await fetch("/a"); $write(count, v) }', '<b on:click={() => { setTimeout(save, 50) }}>{count}</b>', '<b on:click={() => { setTimeout(() => { save(7); $write(count, 1) }, 50) }}>{count}</b>'),
  },
  'leaf-element-is-target': {
    same: shows('<input on:keydown={(e) => onChange?.(e.currentTarget.value)}/>', '<input on:keydown={(e) => onChange?.(e.target.value)}/>'),
    alike: shows('<section on:click={(e) => onChange?.(e.currentTarget)}><b/></section>', '<section on:click={(e) => onChange?.(e.target)}><b/></section>'),
  },
  'native-event-is-the-event': { same: click('(e) => onChange?.(e.nativeEvent)', '(e) => onChange?.(e)'), alike: click('(e) => onChange?.(e.detail)', '(e) => onChange?.(e)') },
  'hook-function-by-itself': {
    same: parts(...TOGGLE, '<b on:click={() => toggle(n)}>x</b>', '<b on:click={() => o.toggle(n)}>x</b>'),
    alike: parts(...TOGGLE, '<b on:click={() => toggle(n)}>x</b>', '<b on:click={() => o.close(n)}>x</b>'),
  },
  'not-cleaned-up-yet': {
    same: parts(...UNLESS('stopped = true', 'if (!stopped) onChange?.(n)')),
    // a cleanup that only asks, and an answer that comes too late
    alike: parts(...UNLESS('stopped = true', 'onChange?.(n); if (!stopped) root.current?.focus()')),
  },
  'one-at-a-time': {
    same: parts(...TICKS('t = setTimeout(go, 50)', 't = setTimeout(go, 50)')),
    // two are waiting after the first run, and the cleanup only knows the id of one
    alike: parts(...TICKS('t = setTimeout(go, 50); setTimeout(go, 90)', 't = setTimeout(go, 50); setTimeout(go, 90)')),
  },
  'stopped-before-a-change': {
    same: parts(LISTEN('[n, onChange]', "const f = () => onChange?.(n); window.addEventListener('online', f)"), LISTEN('[n, onChange]', "const f = () => onChange?.(n); window.addEventListener('online', f)")),
    alike: parts("  effect after [n, onChange] { window.addEventListener('online', () => onChange?.(n)) }", "  effect after [n, onChange] { window.addEventListener('online', () => onChange?.(n)) }"),
  },
  'made-in-the-newest-render': {
    same: without(parts("  import { Button } from './button'", "  import { Button } from './button'", '<Button onClick={() => onChange?.(count)}/>'), '; root.current?.focus()'),
    alike: without(parts("  import { Slider } from './slider'", "  import { Slider } from './slider'", '<Slider onMove={(v) => $write(count, v)} onDone={() => onChange?.(count)}/>'), '; root.current?.focus()'),
  },
  'state-nobody-writes': { same: parts('  cell size = 4', '', '<i data-x={size}/>', '<i data-x={4}/>'), alike: parts('  cell size = 4', '', '<i data-x={size} on:click={() => $write(size, 5)}/>', '<i data-x={4}/>') },
  'memo-follows-its-reads': {
    same: parts('  memo sum [n, count] = n + count', '  derived sum = n + count', '<i data-x={sum}/>'),
    alike: parts('  memo sum [n] = n + count', '  derived sum = n + count', '<i data-x={sum}/>'),
  },

  // ---- effects ----
  'dependencies-are-a-set': { same: parts('  effect after [n, label] { document.title = label + n }', '  effect after [label, n] { document.title = label + n }'), alike: parts('  effect after [n, label] { document.title = label + n }', '  effect after [label] { document.title = label + n }') },
  'constant-dependency': {
    same: parts('  effect after [n, root] { root.current?.scrollTo(n, 0) }', '  effect after [n] { root.current?.scrollTo(n, 0) }', '<p ref={root}/>'),
    alike: parts('  effect after [n, count] { root.current?.scrollTo(n, 0) }', '  effect after [n] { root.current?.scrollTo(n, 0) }', '<p ref={root}/>'),
  },
  'effect-may-run-before-paint': { same: parts('  effect after [n] { document.title = `${n}` }', '  effect before [n] { document.title = `${n}` }'), alike: parts('  effect before [n] { document.title = `${n}` }', '  effect after [n] { document.title = `${n}` }') },
  'idle-run': { same: parts('  effect after [n] { if (n > 3) return; }', ''), alike: parts('  effect after [n] { if (n > 3) return; document.title = `${n}` }', '') },
  'repeat-changes-nothing': { same: parts('  effect after every { $write(count, n) }', '  effect after [n] { $write(count, n) }'), alike: parts('  effect after every { document.title = `${n}` }', '  effect after [n] { document.title = `${n}` }') },
  'listener-renewed': { same: parts(LISTEN('[n]'), LISTEN('mount')), alike: parts(LISTEN('[n]', 'const f = setInterval(() => $write(open, true), 100)', 'clearInterval(f)'), LISTEN('mount', 'const f = setInterval(() => $write(open, true), 100)', 'clearInterval(f)')) },
  'listener-is-not-seen': {
    same: parts('  effect after [n, onChange] { onChange?.(n) }', '  listens onChange\n  effect after [n] { onChange?.(n) }'),
    alike: parts('  effect after [n, onChange] { onChange?.(n) }', '  effect after [n] { onChange?.(n) }'),
  },
  'sees-nothing-of-the-page': {
    same: parts('  effect after [n] { localStorage.setItem("n", `${n}`) }', '  effect render [n] { localStorage.setItem("n", `${n}`) }'),
    alike: parts('  effect after [n] { localStorage.setItem("n", `${root.current.offsetTop}`) }', '  effect render [n] { localStorage.setItem("n", `${root.current.offsetTop}`) }', '<p ref={root}/>'),
  },
  'order-of-strangers': {
    same: parts('  effect after [n] { $write(count, n) }\n  effect after [on] { $write(open, on) }', '  effect after [on] { $write(open, on) }\n  effect after [n] { $write(count, n) }'),
    alike: parts('  effect after [n] { localStorage.setItem("n", `${n}`) }\n  effect after [on] { localStorage.setItem("on", `${on}`) }', '  effect after [on] { localStorage.setItem("on", `${on}`) }\n  effect after [n] { localStorage.setItem("n", `${n}`) }'),
  },
  'tracked-reads-are-dependencies': { same: parts('  effect after [n] { document.title = `${n}` }', '  effect after tracked { document.title = `${n}` }'), alike: parts('  effect after [n] { document.title = `${n}${label}` }', '  effect after tracked { document.title = `${n}${label}` }') },

  // ---- views ----
  'neighbouring-texts-join': { same: shows("<p>a{'b'}</p>", '<p>ab</p>'), alike: shows('<p>a<i/>b</p>', '<p>ab<i/></p>') },
  'space-at-the-edge-of-a-block': { same: shows('<p>{n} left</p>', "<p>{n} left{' '}</p>"), alike: shows('<span>{n} left</span>', "<span>{n} left{' '}</span>") },
  'nothing-shows-nothing': { same: shows('<p>{on}</p>', '<p></p>'), alike: shows('<p>{on}</p>', '<p>{on}</p>') },
  'attribute-left-out': { same: attr('title={null}', ''), alike: attr('', 'title={false}') },
  'boolean-attribute': { same: shows('<button disabled={n}/>', '<button disabled={!!n}/>'), alike: attr('aria-disabled={n}', 'aria-disabled={!!n}') },
  'words-for-true-and-false': { same: attr('aria-pressed={on}', "aria-pressed={on ? 'true' : 'false'}"), alike: attr('title={on}', "title={on ? 'true' : 'false'}") },
  'number-as-text': { same: attr('tabindex={-1}', 'tabindex="-1"'), alike: attr('tabindex={-1}', 'tabindex="1"') },
  'classes-are-a-set': { same: attr('class="a b"', 'class="b  a"'), alike: attr("class={cn('a', 'b')}", "class={cn('b', 'a')}") },
  'class-builder': {
    same: parts("  import clsx from 'clsx'", "  import clsx from 'clsx'", "<i class={clsx('a', on && 'b')}/>", "<i class={['a', on && 'b']}/>"),
    alike: attr("class={cn('a', on && 'b')}", "class={['a', on && 'b']}"),
  },
  'empty-class': { same: attr('class=""', ''), alike: attr('title=""', '') },
  'pixels-are-added': { same: attr('style={{ width: n }}', 'style={{ width: `${n}px` }}'), alike: attr('style={{ opacity: n }}', 'style={{ opacity: `${n}px` }}') },
  'style-as-properties': { same: attr("style={{ color: 'red', width: 5 }}", 'style="color: red; width: 5px"'), alike: attr("style={{ border: '0', borderTop: '1px solid' }}", 'style="border-top: 1px solid; border: 0"') },
  'handler-does-the-same': { same: click('() => onChange?.(n)', '() => { const v = n; if (onChange) onChange(v) }'), alike: shows('<b on:click={() => onChange?.(n)}>x</b>', '<b on:mousedown={() => onChange?.(n)}>x</b>') },
  'modifier-is-a-call': {
    same: shows('<b on:click={(e) => { e.preventDefault(); onChange?.(n) }}>x</b>', '<b on:click-prevent={() => onChange?.(n)}>x</b>'),
    alike: shows('<b on:click={(e) => { onChange?.(n); e.preventDefault() }}>x</b>', '<b on:click-prevent={() => onChange?.(n)}>x</b>'),
  },
  'focus-events-bubble': {
    same: shows('<input on:focusin={() => $write(open, true)}/>', '<input on:focus={() => $write(open, true)}/>'),
    alike: shows('<section on:focusin={() => $write(open, true)}><button/></section>', '<section on:focus={() => $write(open, true)}><button/></section>'),
  },
  'change-with-input': {
    same: shows('<input type="checkbox" on:input={(e) => onChange?.(e.target.checked)}/>', '<input type="checkbox" on:change={(e) => onChange?.(e.target.checked)}/>'),
    alike: shows('<input type="text" on:input={(e) => onChange?.(e.target.value)}/>', '<input type="text" on:change={(e) => onChange?.(e.target.value)}/>'),
  },
  'passive-does-not-matter': {
    same: shows('<p on:wheel={() => onChange?.(n)}/>', '<p on:wheel-passive={() => onChange?.(n)}/>'),
    alike: shows('<p on:wheel={(e) => e.preventDefault()}/>', '<p on:wheel-passive={(e) => e.preventDefault()}/>'),
  },
  'shown-as-typed': {
    same: shows('<input value={text} on:input={(e) => $write(text, e.target.value)}/>', '<input value={text} on:input={(e) => $write(text, e.target.value)}/>'),
    alike: shows('<input value={text} on:input={(e) => $write(text, e.target.value.trim())}/>', '<input value={text} on:input={(e) => $write(text, e.target.value.trim())}/>'),
  },
  'rows-worked-out-first': {
    same: shows('<ul>{items.map((i) => i.name).map((name, k) => <li key={k}>{name}</li>)}</ul>', '<ul>{items.map((i, k) => <li key={k}>{i.name}</li>)}</ul>'),
    alike: shows('<ul>{items.filter((i) => i.name).map((i, k) => <li key={k}>{i.name}</li>)}</ul>', '<ul>{items.map((i, k) => <li key={k}>{i.name}</li>)}</ul>'),
  },
  'copy-in-the-same-order': {
    same: shows('<ul>{Array.from(items).map((i) => <li key={i.id}>{i.name}</li>)}</ul>', '<ul>{items.map((i) => <li key={i.id}>{i.name}</li>)}</ul>'),
    alike: shows('<ul>{[...items].reverse().map((i) => <li key={i.id}>{i.name}</li>)}</ul>', '<ul>{items.map((i) => <li key={i.id}>{i.name}</li>)}</ul>'),
  },
  'constant-start': { same: shows('<input defaultValue="a"/>', '<input value="a"/>', 'svelte'), alike: shows('<input defaultValue={label}/>', '<input value={label}/>', 'svelte') },
  'no-key-is-the-place': {
    same: shows('<ul>{items.map((i, k) => <li key={k}>{i.name}</li>)}</ul>', '<ul>{items.map((i) => <li>{i.name}</li>)}</ul>'),
    alike: shows('<ul>{items.map((i) => <li key={i.id}>{i.name}</li>)}</ul>', '<ul>{items.map((i) => <li>{i.name}</li>)}</ul>'),
  },
  'key-made-of-the-place': {
    same: shows('<ul>{items.map((i, k) => <li key={k + 1}>{i.name}</li>)}</ul>', '<ul>{items.map((i, k) => <li key={k}>{i.name}</li>)}</ul>'),
    alike: shows('<ul>{items.map((i, k) => <li key={k + n}>{i.name}</li>)}</ul>', '<ul>{items.map((i, k) => <li key={k}>{i.name}</li>)}</ul>'),
  },
  'nobody-hears-the-result': {
    same: { react: whole("  import { Save } from './save'", '<Save on:onPick={() => onChange?.(n)}/>'), output: whole("  import { Save } from './save'", '<Save on:onPick={() => { onChange?.(n) }}/>'), source: 'angular' },
    alike: { react: whole("  import { Save } from './save'", '<Save onPick={() => onChange?.(n)}/>'), output: whole("  import { Save } from './save'", '<Save onPick={() => { onChange?.(n) }}/>'), source: 'angular' },
  },
  'void-is-not-used': { same: GIVES('void', "<u on:click={() => { pick.put('a') }}/>"), alike: GIVES('string', "<u data-put={typeof pick.put('a')}/>") },
  'new-node-looks-the-same': { same: shows('{open ? <p>a</p> : <p>b</p>}', '{open ? <p>a</p> : <p>b</p>}'), alike: shows('{open ? <input name="a"/> : <input name="b"/>}', '{open ? <input name="a"/> : <input name="b"/>}') },
  'written-in-place': {
    same: { react: `  private component Dot({ size }: { size: number })\n  view <u data-size={size}/>\n${whole('', '<Dot size={n}/>')}`, output: whole('', '<u data-size={n}/>') },
    alike: { react: `  private component Dot({ size }: { size: number })\n  cell own = 1\n  view <u data-size={size} data-own={own} on:click={() => $write(own, 2)}/>\n${whole('', '<Dot size={n}/>')}`, output: whole('', '<u data-size={n} data-own={1}/>') },
  },
  'default-stands-in-for-undefined': {
    same: { react: whole('', "<i data-x={label === undefined ? 'x' : label}/>"), output: whole('', '<i data-x={label}/>').replace('{ n, label,', "{ n, label = 'x',") },
    alike: { react: whole('', "<i data-x={label || 'x'}/>"), output: whole('', '<i data-x={label}/>').replace('{ n, label,', "{ n, label = 'x',") },
  },
  'default-made-once': {
    same: { react: tagged(whole('', '<i data-x={tags.length}/>'), "['a']"), output: beside(tagged(whole('', '<i data-x={tags.length}/>'), 'defaultTags'), "const defaultTags = ['a']") },
    // the list of React is another one at every render, and the effect runs each time
    alike: { react: tagged(whole('  effect after [tags] { onChange?.(tags.length) }', '<i data-x={tags.length}/>'), "['a']"), output: beside(tagged(whole('  effect after [tags] { onChange?.(tags.length) }', '<i data-x={tags.length}/>'), 'defaultTags'), "const defaultTags = ['a']") },
  },
  'function-of-a-hook-is-one': { same: TAKEN('derived up = o[0]', 'cell flip = o[1]'), alike: TAKEN('cell up = o[0]', 'cell flip = o[1]') },
  'ref-of-the-newest-render': {
    same: parts('  box latest = onChange\n  effect render every { latest.current = onChange }', '', '<b on:click={() => latest.current?.(n)}>x</b>', '<b on:click={() => onChange?.(n)}>x</b>'),
    alike: parts('  box latest = onChange\n  effect after mount { latest.current = onChange }', '', '<b on:click={() => latest.current?.(n)}>x</b>', '<b on:click={() => onChange?.(n)}>x</b>'),
  },
  'attach-by-function': { same: shows('<p ref={(el) => { root.current = el }}/>', '<p ref={root}/>'), alike: shows('<p ref={(el) => { root.current = el; onChange?.(el) }}/>', '<p ref={root}/>') },
  'constant-key': { same: shows('<p key="a">x</p>', '<p>x</p>'), alike: shows('<p key={n}>x</p>', '<p>x</p>') },
  'portal-default-is-body': { same: shows('<Portal><p/></Portal>', "<Portal to={'body'}><p/></Portal>"), alike: shows('<Portal><p/></Portal>', "<Portal to={'#top'}><p/></Portal>") },
  'declared-type': { same: attr('title={on}', ''), alike: { react: whole('', '<i title={on}/>').replace('on: boolean', 'on: unknown'), output: whole('', '<i/>').replace('on: boolean', 'on: unknown') } },

  'markup-that-is-nothing': {
    same: titled("{typeof title === 'function' ? <>{title()}</> : typeof title === 'boolean' ? <></> : title !== undefined ? <>{title}</> : <></>}"),
    // something stands in for it on one side only
    alike: titled("{typeof title === 'function' ? <>{title()}</> : typeof title === 'boolean' ? <></> : title !== undefined ? <>{title}</> : <>none</>}"),
  },
  'rest-carries-children': {
    same: { react: '  component C({ n, ...more }: { n: number })\n  view <div data-x={n} {...more}/>', output: '  component C({ n, children, ...more }: { n: number; children?: ReactNode })\n  view <div data-x={n} {...more}>{children}</div>' },
    alike: { react: '  component C({ n, ...more }: { n: number })\n  view <div data-x={n} {...more}>x</div>', output: '  component C({ n, children, ...more }: { n: number; children?: ReactNode })\n  view <div data-x={n} {...more}>{children}</div>' },
  },
  'markup-is-a-function': {
    same: { react: '  component C({ n, children }: { n: number; children?: ReactNode })\n  view <div>{children ? children : <i/>}</div>', output: "  component C({ n, children }: { n: number; children?: ReactNode })\n  view <div>{children ? children : typeof children === 'number' ? <b/> : <i/>}</div>" },
    alike: { react: "  component C({ n, children }: { n: number; children?: ReactNode })\n  view <div>{typeof children === 'string' ? <b/> : <i/>}</div>", output: "  component C({ n, children }: { n: number; children?: ReactNode })\n  view <div>{typeof children === 'string' ? <b/> : <i/>}</div>" },
  },
  'rest-holds-no-named-prop': {
    same: { react: '  component C({ n, className, ...more }: { n: number; className?: string })\n  view <div {...more} class={className} data-x={n}/>', output: '  component C({ n, className, ...more }: { n: number; className?: string })\n  view <div class={className} {...more} data-x={n}/>' },
    // nobody names the title, so the rest may hold one
    alike: { react: '  component C({ n, className, ...more }: { n: number; className?: string })\n  view <div {...more} title="a" class={className} data-x={n}/>', output: '  component C({ n, className, ...more }: { n: number; className?: string })\n  view <div title="a" class={className} {...more} data-x={n}/>' },
  },

  // ---- names ----
  'same-role': {
    same: parts('  cell size = 1', '  cell width = 1', '<i data-x={size} on:click={() => $write(size, 2)}/>', '<i data-x={width} on:click={() => $write(width, 2)}/>'),
    alike: parts('  cell size = 1', '  cell width = 2', '<i data-x={size} on:click={() => $write(size, 2)}/>', '<i data-x={width} on:click={() => $write(width, 2)}/>'),
  },
  'same-file': {
    same: parts("  import { tone } from '@/lib/tone'", "  import { tone } from '../lib/tone'", '<i data-x={tone(n)}/>'),
    alike: parts("  import { tone } from '@/lib/tone'", "  import { tone } from '../lib/tones'", '<i data-x={tone(n)}/>'),
  },
  'library-counterpart': { same: parts("  import { X } from 'lucide-react'", "  import { X } from '@lucide/vue'", '<X/>'), alike: parts("  import { X } from 'lucide-react'", "  import { Check } from '@lucide/vue'", '<X/>', '<Check/>') },
  'attribute-handed-to-a-library': {
    same: parts("  import { X } from 'lucide-react'", "  import { X } from '@lucide/vue'", '<X aria-hidden={true} data-n={n}/>', '<X aria-hidden="true" data-n={`${n}`}/>'),
    alike: parts("  import { X } from 'lucide-react'", "  import { X } from '@lucide/vue'", '<X aria-hidden={true} filled={true}/>', '<X aria-hidden="true" filled="true"/>'),
  },
  'compared-where-used': { same: parts('  derived next = n + 1', '', '<i data-x={next}/>', '<i data-x={n + 1}/>'), alike: parts('  derived next = n + 1', '', '<i data-x={next}/>', '<i data-x={n + 2}/>') },
  'not-used-anywhere': { same: parts('  derived next = n + 1', ''), alike: parts('  derived next = n + 1', '', '<i data-x={next}/>', '<i/>') },
};
