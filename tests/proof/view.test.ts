import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProofReport } from '../../src/form/proof-types.js';
import type { FormNode, FormSource } from '../../src/form/types.js';
import { anew } from '../../src/form/live/branches.js';
import { playWhatIsProved, prove } from './checked.js';
import { unit } from './forms.js';
import { told } from './told.js';

playWhatIsProved(97);

const HEAD = `
  import { cn } from './cn'
  import { AnimatePresence } from 'motion/react'
  component C({ n, on, maybe, label, any, items, className, children, footer, row, onPick }: { n: number; on: boolean; maybe?: boolean; label?: string; any: unknown; items: { id: string; name: string; done: boolean }[]; className?: string; children?: ReactNode; footer?: ReactNode; row?: (item: unknown) => ReactNode; onPick?: (v: unknown) => void })
  cell open = false
  cell text = ''
  element root
  box rows = {}`;
const whole = (view: string): string => `${HEAD}
  view <main>${view}<button on:click={() => { $write(open, !$latest(open)); $write(text, items[0].id) }}>x</button></main>`;
const report = (react: string, output: string, source: Exclude<FormSource, 'react'>): ProofReport => prove([unit('react', whole(react))], [unit(source, whole(output))])[0]!;

const ALL = ['vue', 'svelte', 'angular'] as const;
type Row = [what: string, react: string, output: string, sources?: readonly Exclude<FormSource, 'react'>[]];

const SAME: Row[] = [
  // attributes
  ['true on an attribute that is on or off', '<input disabled/>', '<input disabled={true}/>'],
  ['a value that may be missing on an attribute that is on or off', '<input disabled={label}/>', '<input disabled={!!label}/>'],
  ['aria words from a boolean', '<i aria-expanded={open}/>', "<i aria-expanded={open ? 'true' : 'false'}/>"],
  ['aria words from a boolean that may be missing', '<i aria-busy={maybe}/>', "<i aria-busy={maybe == null ? undefined : maybe ? 'true' : 'false'}/>"],
  ['an attribute that is only there sometimes', "<i title={on ? 'yes' : undefined}/>", "<i title={on ? 'yes' : null}/>"],
  ['data words from a boolean', '<i data-on={on}/>', '<i data-on={String(on)}/>'],
  ['the order of attributes', '<i id="a" title="b"/>', '<i title="b" id="a"/>'],
  // class and style
  ['names every framework writes alike, in an object', "<i {...{ id: 'a', 'aria-label': label }}/>", "<i {...{ id: 'a', 'aria-label': label }}/>"],
  ['a ref function that keeps the element under its place', '<p ref={(el) => { rows.current[n] = el }}/>', '<p ref={(node) => { rows.current[n] = node }}/>'],
  ['a ref function that keeps it in state', '<p ref={(el) => { $write(text, el) }}/>', '<p ref={(el) => { $write(text, el) }}/>'],
  ['class names in one text or in a list', "<i class={`tag ${on ? 'on' : ''}`}/>", "<i class={['tag', on && 'on']}/>", ['vue', 'svelte']],
  ['class names in one text or in a list Angular takes', "<i class={`tag ${on ? 'on' : ''}`}/>", "<i class={['tag', on ? 'on' : '']}/>"],
  ['class names in an object', "<i class={`tag ${on ? 'on' : ''}`}/>", '<i class={{ tag: true, on }}/>'],
  ['a class of the parent beside an own one', "<i class={className ? `a ${className}` : 'a'}/>", "<i class={['a', className]}/>", ['vue', 'svelte']],
  ['a class that may be missing', '<i class={className}/>', "<i class={className ?? ''}/>"],
  ['numbers without a unit', '<i style={{ zIndex: 2, lineHeight: 1.5 }}/>', "<i style={{ zIndex: '2', lineHeight: '1.5' }}/>"],
  ['a custom property is taken as it is', "<i style={{ '--gap': n }}/>", "<i style={{ '--gap': `${n}` }}/>"],
  ['a style that is only there sometimes', "<i style={{ color: on ? 'red' : undefined }}/>", "<i style={on ? { color: 'red' } : {}}/>"],
  // text
  ['a number shows, 0 too', '<p>{n}</p>', '<p>{`${n}`}</p>'],
  ['text in pieces', '<p>{n} of {items.length}</p>', '<p>{`${n} of ${items.length}`}</p>'],
  ['a space at the end of a block, from how a file is laid out', '<p class="inline-flex">{n} left</p>', '<p class="inline-flex">{n} left{" "}</p>'],
  ['a space before the first word of a block', '<button><b/>{n} left</button>', '<button>{" "}<b/>{n} left{" "}</button>'],
  ['nothing for null', '<p>{label ?? null}</p>', "<p>{label === undefined ? '' : label}</p>"],
  // conditions
  ['a condition turned around', '{open ? <p>a</p> : <b>b</b>}', '{!open ? <b>b</b> : <p>a</p>}'],
  ['conditions inside each other', '{open ? (on ? <p>a</p> : null) : null}', '{open && on ? <p>a</p> : null}'],
  ['a chain of conditions', "{n === 1 ? <p>a</p> : n === 2 ? <b>b</b> : null}", "<>{n === 1 ? <p>a</p> : null}{n !== 1 && n === 2 ? <b>b</b> : null}</>"],
  // lists
  ['a fragment around a list', '<>{items.map((x) => <li key={x.id}>{x.name}</li>)}</>', '{items.map((y) => <li key={y.id}>{y.name}</li>)}'],
  ['a filter written first', '{items.filter((x) => x.done).map((x) => <li key={x.id}>{x.name}</li>)}', '{items.filter((item) => item.done).map((item) => <li key={item.id}>{item.name}</li>)}'],
  ['a name for something of the row', '{items.map((x) => { const s = x.done ? "a" : "b"; return <li key={x.id} class={s}>{x.name}</li> })}', '{items.map((x) => <li key={x.id} class={x.done ? "a" : "b"}>{x.name}</li>)}'],
  // slots, portals, html
  ['content of the parent', '<p>{children}</p>', '<p><Slot name="children"/></p>'],
  ['a portal to a place', '<Portal to="#top"><p>{label}</p></Portal>', "<Portal to={'#top'}><p>{label}</p></Portal>"],
  ['markup as text', '<p html={label}/>', '<p html={label}/>'],
  // events
  ['a handler by name or in place', '<b on:click={() => onPick?.(n)}/>', '<b on:click={(event) => { onPick?.(n) }}/>'],
  ['a guard in the handler and in front of it', '<b on:click={(e) => { if (e.target === e.currentTarget) onPick?.(n) }}/>', '<b on:click-self={() => onPick?.(n)}/>', ['vue']],
  ['the key asked for in two ways', "<b on:keydown={(e) => { if (e.key === 'Enter' || e.key === ' ') onPick?.(n) }}/>", "<b on:keydown={(e) => { if (e.key !== 'Enter' && e.key !== ' ') return; onPick?.(n) }}/>"],
  // motion
  ['motion values', '<motion.div initial={{ opacity: 0 }} animate={{ opacity: open ? 1 : 0.5 }}/>', '<motion.div animate={{ opacity: open ? 1 : 0.5 }} initial={{ opacity: 0 }}/>'],
];

const NOT_SAME: [...Row, says?: RegExp][] = [
  // attributes: what each framework makes of true, false, null and ''
  ['false on a plain attribute: React leaves it out, the others write the word', '<i title={on}/>', '<i title={on}/>', ALL, /title/],
  ['an empty text on an attribute that is on or off: off in React, on in Vue', '<input disabled={label}/>', '<input disabled={label}/>', ['vue'], /disabled/],
  ['a bare aria attribute is empty in a template and "true" in React', '<i aria-hidden/>', '<i aria-hidden=""/>', ALL, /aria-hidden/],
  ['aria from a value that is no boolean', '<i aria-pressed={label}/>', '<i aria-pressed={!!label}/>', ALL, /aria-pressed/],
  ['an attribute React would not have', '<i/>', '<i title={label}/>', ALL, /title/],
  ['aria words where a missing value counts as false', '<i aria-busy={maybe}/>', "<i aria-busy={maybe ? 'true' : 'false'}/>", ALL, /aria-busy/],
  ['a missing value as the word undefined', '<i data-x={maybe}/>', '<i data-x={String(maybe)}/>', ALL, /data-x/],
  ['another element name', '<p>{label}</p>', '<div>{label}</div>', ALL, /<p>.*<div>|<div>.*<p>/],
  // class and style
  ['one class more', '<i class="a b"/>', '<i class="a b c"/>', ALL, /`?c`?/],
  ['a missing class is a word in a text', '<i class={`a ${className}`}/>', "<i class={['a', className]}/>", ['vue', 'svelte'], /class/],
  ['a class under another condition', "<i class={cn('a', on && 'b')}/>", "<i class={cn('a', open && 'b')}/>", ALL, /class/],
  ['a false in a list, which Angular writes as a class', "<i class={`tag ${on ? 'on' : ''}`}/>", "<i class={['tag', on && 'on']}/>", ['angular'], /class `false`/],
  ['a name with a space in a list, which Angular leaves out', '<i class="tag wide"/>', "<i class={['tag wide']}/>", ['angular'], /tag/],
  ['a name in a list nobody knows, which Angular may leave out', '<i class={cn(className)}/>', '<i class={[className]}/>', ['angular'], /has a space/],
  ['pixels forgotten', '<i style={{ width: n }}/>', '<i style={{ width: n }}/>', ALL, /width/],
  ['pixels on a number that has no unit', '<i style={{ opacity: n }}/>', '<i style={{ opacity: `${n}px` }}/>', ALL, /opacity/],
  ['pixels on a custom property', "<i style={{ '--gap': n }}/>", "<i style={{ '--gap': `${n}px` }}/>", ALL, /--gap/],
  // text
  ['true shows as a word outside React', '<p>{on}</p>', '<p>{on}</p>', ALL, /'true'/],
  ['0 shows when it is the test of &&', '<p>{n && <b>x</b>}</p>', '<p>{n ? <b>x</b> : null}</p>', ALL, /n/],
  ['a space more in a line', '<span>{label}</span>', "<span>{label}{' '}</span>", ALL],
  ['a space more between two parts of a block', '<p>{label}<b>x</b></p>', "<p>{label}{' '}<b>x</b></p>", ALL],
  ['a space more in a block that a class puts in a line', '<p class="mt-2 inline">{label}</p>', "<p class=\"mt-2 inline\">{label}{' '}</p>", ALL],
  ['a space more where a class around it keeps spaces', '<div class="whitespace-pre-wrap"><p>{label}</p></div>', "<div class=\"whitespace-pre-wrap\"><p>{label}{' '}</p></div>", ALL],
  ['a space more in a block that stands in a pre', '<pre><p>{label}</p></pre>', "<pre><p>{label}{' '}</p></pre>", ALL],
  ['a no-break space more', '<p>{label}</p>', "<p>{label}{'\u00a0'}</p>", ALL],
  ['a list shown as text', '<p>{items.map((x) => x.name)}</p>', "<p>{items.map((x) => x.name).join(', ')}</p>", ALL],
  // conditions
  ['the two sides changed places', '{open ? <p>a</p> : <b>b</b>}', '{open ? <b>b</b> : <p>a</p>}', ALL],
  ['a case that is missing', "{n === 1 ? <p>a</p> : n === 2 ? <b>b</b> : null}", '{n === 1 ? <p>a</p> : null}', ALL],
  ['both parts of a chain at once', '{open ? <p>a</p> : on ? <b>b</b> : null}', '<>{open ? <p>a</p> : null}{on ? <b>b</b> : null}</>', ALL],
  // lists
  ['keys by place where React knows the rows', '{items.map((x) => <li key={x.id}><input/></li>)}', '{items.map((x, i) => <li key={i}><input/></li>)}', ALL, /knows a row again by `item.id`/],
  ['a list the other way round', '{items.map((x) => <li key={x.id}>{x.name}</li>)}', '{items.toReversed().map((x) => <li key={x.id}>{x.name}</li>)}', ALL],
  ['rows left out', '{items.map((x) => <li key={x.id}>{x.name}</li>)}', '{items.filter((x) => x.done).map((x) => <li key={x.id}>{x.name}</li>)}', ALL],
  ['the empty case of a list', '{items.length ? items.map((x) => <li key={x.id}>{x.name}</li>) : <p>none</p>}', '{items.map((x) => <li key={x.id}>{x.name}</li>)}', ALL],
  // slots, portals, html
  ['the content in another place', '<p>{children}</p><b/>', '<p/><b>{children}</b>', ALL],
  ['another slot', '<p>{footer}</p>', '<p>{children}</p>', ALL],
  ['another fallback', '<p>{footer ?? <b/>}</p>'.replace('{footer ?? <b/>}', '<Slot name="footer"><b/></Slot>'), '<p><Slot name="footer"><i/></Slot></p>', ALL],
  ['a portal that stays in place', '<Portal to="#top"><p/></Portal>', '<p/>', ALL],
  ['markup as text shown as plain text', '<p html={label}/>', '<p>{label}</p>', ALL],
  // events
  ['the handler hears another event', '<b on:click={() => onPick?.(n)}/>', '<b on:pointerdown={() => onPick?.(n)}/>', ALL, /React listens to `click` on <b> and .* does not/],
  ['on the way down and not on the way up', '<div on:click={() => onPick?.(n)}><b/></div>', '<div on:click-capture={() => onPick?.(n)}><b/></div>', ALL],
  ['the event stops here', '<b on:click={() => onPick?.(n)}/>', '<b on:click-stop={() => onPick?.(n)}/>', ALL, /stopPropagation/],
  ['prevented only sometimes', "<b on:keydown={(e) => { if (e.key === 'a') { e.preventDefault(); onPick?.(n) } }}/>", "<b on:keydown-prevent={(e) => { if (e.key === 'a') onPick?.(n) }}/>", ALL, /preventDefault/],
  ['the element the event hit, where it holds others', '<ul on:click={(e) => onPick?.(e.currentTarget)}><li/></ul>', '<ul on:click={(e) => onPick?.(e.target)}><li/></ul>', ALL, /target/],
  ['a handler that throws before it stores what was typed', '<input value={text} on:input={(e) => { onPick(1); $write(text, e.target.value) }}/>', '<input value={text} on:input={(e) => { onPick(1); $write(text, e.target.value) }}/>', ALL, /back into the field/],
  // presence and motion
  ['leaves at once', '<Presence>{open && <motion.div exit={{ opacity: 0 }}/>}</Presence>', '{open && <motion.div exit={{ opacity: 0 }}/>}', ALL],
  ['another motion value', '<motion.div animate={{ x: n }}/>', '<motion.div animate={{ x: n + 1 }}/>', ALL, /animate/],
  ['a motion prop that only one side lets a spread replace', '<motion.b whileTap={{ scale: 0.9 }} {...any}/>', '<motion.b {...any} whileTap={{ scale: 0.9 }}/>', ALL, /spreads props after `whileTap`/],
  ['the same, with another value to begin with', '<motion.b whileTap={{ scale: 0.9 }} {...any}/>', '<motion.b {...any} whileTap={{ scale: 0.8 }}/>', ALL, /`whileTap` is not the same/],
  ['a motion prop left out', '<motion.div animate={{ x: n }} whileTap={{ scale: 0.9 }}/>', '<motion.div animate={{ x: n }}/>', ALL, /whileTap/],
  // refs
  ['an object nobody knows on an element', '<i {...any}/>', '<i {...any}/>', ALL, /nothing shows which names it holds/],
  ['content in an object, which only React shows', '<i {...{ children: label }}/>', '<i {...{ children: label }}/>', ALL, /`children`/],
  ['a change handler in an object, which only React runs while typing', '<input {...{ onChange: () => alert(1) }}/>', '<input {...{ onChange: () => alert(1) }}/>', ALL, /`onChange`/],
  ['a style in an object with a handler', "<i {...{ style: { width: 3 }, onClick: () => alert(1) }}/>", "<i {...{ style: { width: 3 }, onClick: () => alert(1) }}/>", ALL, /`style`/],
  ['a handler in an object, which is the one of the newest render', '<i {...{ onClick: () => onPick?.(1) }}/>', '<i {...{ onClick: () => onPick?.(1) }}/>', ALL, /only compared as values/],
  ['a ref function that tells the parent, which React does again after each render', '<p ref={(el) => { onPick?.(el) }}/>', '<p ref={(el) => { onPick?.(el) }}/>', ALL, /equally often/],
  ['a ref function that counts', '<p ref={(el) => { $write(text, $latest(text) + 1) }}/>', '<p ref={(el) => { $write(text, $latest(text) + 1) }}/>', ALL, /equally often/],
  ['the ref on another element', '<p ref={root}/><b/>', '<p/><b ref={root}/>', ALL, /ref/],
];

for (const [what, react, output, sources = ALL] of SAME) {
  for (const source of sources) {
    test(`view, same in ${source}: ${what}`, () => {
      const r = report(react, output, source);
      assert.equal(r.verdict, 'proved', told(r));
    });
  }
}
for (const [what, react, output, sources = ALL, says] of NOT_SAME) {
  for (const source of sources) {
    test(`view, not proved in ${source}: ${what}`, () => {
      const r = report(react, output, source);
      assert.notEqual(r.verdict, 'proved', told(r));
      const reasons = r.obligations.filter((o) => o.verdict !== 'proved').map((o) => o.reason ?? '');
      if (says) assert.ok(reasons.some((x) => says.test(x)), told(r));
    });
  }
}

test('view: a condition inside a branch that has a key of its own shows the same, and is made anew all the same', () => {
  const keyed = (view: string): ProofReport => {
    const vue = unit('vue', whole(view));
    let n = 0;
    const visit = (node: FormNode): void => {
      if (node.kind === 'when') {
        node.branches = anew(node.branches, () => `C-${++n}`);
        node.branches.forEach((b) => b.children.forEach(visit));
      } else if ('children' in node) node.children.forEach(visit);
    };
    visit(vue.components[0]!.view);
    assert.equal(n, 2, 'each of the two conditions inside stands in a key');
    return prove([unit('react', whole(view))], [vue])[0]!;
  };
  const same = keyed('{open ? (on ? <p>a</p> : <b>c</b>) : (on ? <p>d</p> : <b>e</b>)}');
  assert.equal(same.verdict, 'proved', told(same));
  const typed = keyed('{open ? (on ? <input name="a"/> : <b>c</b>) : (on ? <input name="b"/> : <b>e</b>)}');
  assert.equal(typed.verdict, 'differs', told(typed));
  assert.match(told(typed), /what was typed/);
});

test('view: a value of unknown type is only proved under what the report says about it', () => {
  const r = report('<input disabled={any}/>', '<input disabled={any}/>', 'vue');
  assert.equal(r.verdict, 'proved', told(r));
  assert.ok(r.outside.some((o) => /`any` is not an empty text where it turns an attribute on or off: Vue counts that as on/.test(o)), told(r));
});

test('view: every part has an answer of its own, with its place on both sides', () => {
  const r = report('<p class="a" title={label}>{n}</p>', '<p class="b" title={label}>{n}</p>', 'vue');
  const by = (id: string): ProofReport['obligations'][number] | undefined => r.obligations.find((o) => o.id === `C/view/${id}`);
  assert.equal(by('0.0/title')?.verdict, 'proved');
  assert.equal(by('0.0.0')?.verdict, 'proved');
  const wrong = by('0.0/class')!;
  assert.equal(wrong.verdict, 'differs');
  assert.match(wrong.reason!, /`a`.*`b`|"a".*"b"|'a'.*'b'/);
  assert.equal(wrong.react!.line, wrong.output!.line);
  assert.equal(r.verdict, 'differs');
});
