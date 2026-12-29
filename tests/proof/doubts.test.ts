import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Obligation, ProofReport } from '../../src/form/proof-types.js';
import type { FormSource } from '../../src/form/types.js';
import { prove as proveOnly } from '../../src/proof/index.js';
import { playWhatIsProved, prove } from './checked.js';
import { unit } from './forms.js';

/**
 * `differs` is a claim too: the developer goes and looks for a fault. So it is only made on an example the code allows and
 * the proof's own assumptions leave open. Each pair here once came back as `differs` and is the same, or cannot be told;
 * beside each stands one that does differ, so that a doubt never grows over a fault.
 */
playWhatIsProved(1);

/** Every part here is one line, so how far it is indented says nothing. */
const flat = (text: string): string => text.split('\n').map((l) => l.trim()).join('\n');
const report = (react: string, output: string, source: Exclude<FormSource, 'react'> = 'vue', change?: (c: ReturnType<typeof unit>['components'][number]) => void): ProofReport => {
  const there = unit(source, flat(output));
  change?.(there.components[0]!);
  return prove([unit('react', flat(react))], [there])[0]!;
};
const differing = (r: ProofReport): Obligation[] => r.obligations.filter((o) => o.verdict === 'differs');
const falls = (c: { fallthrough?: true }): void => void (c.fallthrough = true);

/** The same button twice: React says where the class and the handler of a parent go, Vue puts them on the root by itself. */
const says = (own: string, { text = 'n', join = "className ? 'a ' + className : 'a'", heard = 'onClick?.(e)', fallback = '' } = {}): string => `
    component C({ n, className${fallback}, onClick, ...rest }: { n: number; className?: string; onClick?: (e: unknown) => void })
      cell on = false
      view <div {...rest} class={${join}} on:click={(e) => { ${own}; ${heard} }}>{${text}}{on ? <b>on</b> : null}</div>`;
const byItself = (text = 'n', more = ''): string => `
    component C({ n }: { n: number })
      cell on = false${more}
      view <div class="a" on:click={() => { $write(on, true) }}>{${text}}{on ? <b>on</b> : null}</div>`;

test('props Vue puts on the root by itself are followed there: the class is joined, and the handler of a parent runs last', () => {
  const same = report(says('$write(on, true)'), byItself(), 'vue', falls);
  assert.equal(same.verdict, 'proved', same.obligations.map((o) => o.reason).filter(Boolean).join('\n'));
  assert.match([...same.outside].join('\n'), /The Vue file does not declare `className`, `onClick`, which reach its root element all the same/);
  // and so every way of not doing that is found, for exactly the part it is about
  const found = (react: string, vue = byItself()): string[] => differing(report(react, vue, 'vue', falls)).map((o) => o.about);
  assert.deepEqual(found(says('$write(on, true)'), byItself('n + 1')), ['text']);
  // a class nobody knows may be `a` itself, so of the class it is only said that nothing shows it
  for (const join of ["'a'", "className ? className : 'a'"]) {
    const r = report(says('$write(on, true)', { join }), byItself(), 'vue', falls);
    assert.deepEqual(r.obligations.filter((o) => o.verdict !== 'proved').map((o) => o.about), ['view'], join);
  }
  assert.deepEqual(found(says('$write(on, true)', { heard: '' })), ['events']);
  assert.deepEqual(found(says('$write(on, false)')), ['events']);
  // something of the component's own may have the name of the handler: it is not what a parent gives
  const taken = byItself('n', '\n      derived onClick = n');
  assert.equal(report(says('$write(on, true)'), taken, 'vue', falls).verdict, 'proved');
  assert.deepEqual(found(says('$write(on, true)', { heard: '' }), taken), ['events']);
  // without that habit of Vue's the prop is simply missing
  assert.equal(report(says('$write(on, true)').replace(', ...rest', '').replace(' {...rest}', ''), byItself()).verdict, 'differs');
});

test('what lands on the root by itself stays a doubt where it cannot be written down', () => {
  const doubt = (react: string, vue: string): string => {
    const r = report(react, vue, 'vue', falls);
    assert.equal(r.verdict, 'open');
    assert.deepEqual(differing(r), []);
    return r.obligations.map((o) => o.reason).join('\n');
  };
  // code that reads what is given beyond the props would find it there too
  assert.match(doubt(says('$write(on, true)'), byItself('attrs.id ? n : n').replace('{ n }: { n: number }', '{ n, ...attrs }: { n: number }')), /puts `onClick`, which it does not declare, on the root element by itself, and the checker does not follow that here\./);
  // a default React names, which Vue has nowhere
  assert.match(doubt(says('$write(on, true)', { fallback: " = 'b'" }), byItself()), /React takes the prop `className`; the Vue file does not declare it\./);
});

test('a ref only one side keeps is no example: the code may keep it equal to a prop', () => {
  const react = (call: string): string => `
    component C({ wait, onDone }: { wait: number; onDone?: (n: number) => void })
      box latest = wait
      effect before [wait] { latest.current = wait }
      view <button on:click={() => { ${call} }}>x</button>`;
  const vue = `
    component C({ wait, onDone }: { wait: number; onDone?: (n: number) => void })
      view <button on:click={() => { onDone?.(wait) }}>x</button>`;
  const same = report(react('onDone?.(latest.current)'), vue);
  assert.equal(same.verdict, 'open');
  assert.deepEqual(differing(same), []);
  assert.equal(report(react('latest.current = 1; onDone?.(wait + 1)'), vue).verdict, 'differs');
});

test('an example keeps to what the proof takes for granted about a value without a type', () => {
  const written = (value: string): string => `<p>{${value} == null ? '' : typeof ${value} === 'object' ? 'an object' : String(${value})}</p>`;
  const parts = 'component C({ row }: { row: any })';
  const same = report(`${parts}\n view ${written('row.name')}`, `${parts}\n view <p>{row.name}</p>`);
  assert.deepEqual(differing(same), []);
  assert.ok(same.outside.some((s) => /`row\.name` is a text or a number where it is shown/.test(s)));
  assert.equal(report(`${parts}\n view ${written('row.name')}`, `${parts}\n view <p>{row.name + '!'}</p>`).verdict, 'differs');
});

test('what state holds after other code ran is no example when it was written just before', () => {
  const parts = `
      import { usePicker } from './picker'
      component C({ onPick }: { onPick?: (v: string) => void })
      cell text = 'x'`;
  // React hands out a function that writes the state, so the call may lead back to it
  const react = `${parts}
      function pick = (v) => { $write(text, v); onPick?.(v) }
      hook store = usePicker(pick)
      view <i on:click={(e) => pick(e.type)}>{text}</i>`;
  const vue = `${parts}
      function pick = (v) => { $write(text, v); onPick?.(v) }
      view <i on:click={(e) => pick(e.type)}>{text}</i>`;
  assert.deepEqual(differing(report(react, vue)), []);
  assert.equal(report(react, vue.replace('$write(text, v); onPick', "$write(text, v + '!'); onPick")).obligations.some((o) => o.verdict === 'proved' && o.about === 'events'), false);
});

test('what an object nobody can look into gives an element may be what the other side writes', () => {
  const head = `
    import { given } from './given'
    component C({ n, label }: { n: number; label: string })`;
  const r = report(`${head}\n      view <i {...given(n)}>{label}</i>`, `${head}\n      view <i title={label} on:click={() => given(n)}>{label}</i>`);
  assert.equal(r.verdict, 'differs', 'one side spreads an object and the other none');
  const both = report(`${head}\n      view <i {...given(n)}>{label}</i>`, `${head}\n      view <i title={label} {...given(n + 1)}>{label}</i>`);
  assert.equal(both.verdict, 'open');
  assert.match(both.obligations.map((o) => o.reason).join('\n'), /It may be in the object that is spread on the element\./);
  assert.equal(report(`${head}\n      view <i {...given(n)}>{label}</i>`, `${head}\n      view <i {...given(n)}>{label + n}</i>`).verdict, 'differs');
});

test('a function given as a ref may set what a field shows', () => {
  const head = `
    import { showing } from './showing'
    component C({ label }: { label: string })`;
  const r = (ref: string): ProofReport => report(`${head}\n      element root\n      view <input ref={${ref}} defaultValue={label}/>`, `${head}\n      element root\n      view <input ref={root} value={label}/>`);
  assert.deepEqual(differing(r('showing(label)')), []);
  assert.equal(r('root').verdict, 'differs');
});

test('a default held in a constant is compared by what the constant holds', () => {
  const card = (fallback: string, above = ''): string => `${above}
    component Card({ tags = ${fallback}, pick = () => {} }: { tags?: string[]; pick?: () => void })
      view <p on:click={pick}>{tags.length}</p>`;
  const verdict = (output: string): string => report(card("['a']"), output, 'vue').verdict;
  assert.equal(verdict(card('defaultTags', "    module const defaultTags = ['a']")), 'proved');
  assert.equal(verdict(card('defaultTags', "    module const defaultTags = ['a', 'b']")), 'differs');
  assert.notEqual(verdict(card('defaultTags', "    module let defaultTags = ['a']")), 'proved');
});

test('content that rides in the rest of the props in React needs a slot in Vue', () => {
  const card = `
    component Card({ tone, ...props }: { tone: string } & HTMLAttributes<HTMLDivElement>)
      view <section title={tone} {...props}/>`;
  const slot = `
    component Card({ tone, children, ...props }: { tone: string; children?: ReactNode })
      view <section title={tone} {...props}>{children}</section>`;
  assert.equal(report(card, slot).verdict, 'proved');
  assert.equal(report(card, card).verdict, 'differs');
});

test('a callback that waits, once for each item: the checker reads it, the rest of the component is compared, and a loop that waits in between is not the same', () => {
  const component = (loop: string, text = 'sum'): string => `
    component C({ names, run }: { names: string[]; run: (n: string) => Promise<number> })
      cell sum = 0
      function all = async () => { let total = 0; ${loop}; $write(sum, total) }
      view <div><button on:click={() => { all() }}>go</button><b>{${text}}</b></div>`;
  const inTurn = 'for (const x of names) { const r = await run(x); total += r }';
  const atOnce = 'names.forEach(async (x) => { const r = await run(x); total += r })';
  const failed = (r: ProofReport): Obligation[] => r.obligations.filter((o) => o.verdict !== 'proved');
  const other = report(component(inTurn), component(atOnce));
  assert.notEqual(other.verdict, 'proved');
  assert.doesNotMatch(other.obligations.map((o) => o.reason).join('\n'), /checker itself failed/);
  assert.ok(failed(other).every((o) => /all|click/.test(o.id + o.what)), failed(other).map((o) => o.id + ' ' + o.what).join('\n'));
  // the text beside it is compared all the same
  assert.ok(differing(report(component(inTurn), component(atOnce, 'sum + 1'))).some((o) => o.about === 'text'));
  // not played: when the parent's function fails, nobody waits for these callbacks to hear of it, on either side
  const same = proveOnly([unit('react', flat(component(atOnce)))], [unit('vue', flat(component(atOnce)))])[0]!;
  assert.deepEqual(differing(same), []);
  assert.doesNotMatch(same.obligations.map((o) => o.reason).join('\n'), /checker itself failed/);
});
