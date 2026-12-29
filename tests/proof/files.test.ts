import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProofReport } from '../../src/form/proof-types.js';
import { playWhatIsProved, prove } from './checked.js';
import { unit } from './forms.js';
import { told } from './told.js';

playWhatIsProved(10);

/** Several files on each side, by their paths. */
function files(react: Record<string, string>, output: Record<string, string>): Map<string, ProofReport> {
  const units = (source: 'react' | 'vue', all: Record<string, string>) => Object.entries(all).map(([file, text]) => unit(source, text, file));
  return new Map(prove(units('react', react), units('vue', output)).map((r) => [r.component, r]));
}
const verdicts = (all: Map<string, ProofReport>): Record<string, string> => Object.fromEntries([...all].map(([n, r]) => [n, r.verdict]));
const row = (r: ProofReport | undefined, id: string): ProofReport['obligations'][number] => {
  const o = r?.obligations.find((x) => x.id === id);
  assert.ok(o, `no row ${id} in\n${r ? told(r) : 'no report'}`);
  return o;
};

const CARD = `
  component Card({ title, children }: { title: string; children?: ReactNode })
  view <div class="card"><b>{title}</b>{children}</div>`;

test('files: one React file with two components, one file for each in the output', () => {
  const react = `
    component CardTitle({ text }: { text: string })
    view <b>{text}</b>
    component Card({ title }: { title: string })
    view <div><CardTitle text={title}/></div>`;
  const split = {
    'src/CardTitle.vue': `
    component CardTitle({ text }: { text: string })
    view <b>{text}</b>`,
    'src/Card.vue': `
    import CardTitle from './CardTitle.vue'
    component Card({ title }: { title: string })
    view <div><CardTitle text={title}/></div>`,
  };
  const same = files({ 'src/card.tsx': react }, split);
  assert.deepEqual(verdicts(same), { CardTitle: 'proved', Card: 'proved' }, [...same.values()].map(told).join('\n'));

  // the part that is wrong has the difference; the one that uses it is not proved either, and says where to look
  const wrong = files({ 'src/card.tsx': react }, { ...split, 'src/CardTitle.vue': split['src/CardTitle.vue'].replaceAll('<b>', '<i>').replaceAll('</b>', '</i>') });
  assert.deepEqual(verdicts(wrong), { CardTitle: 'differs', Card: 'open' });
  assert.match(row(wrong.get('Card'), 'Card/uses/CardTitle').reason!, /its own report says why/);
});

test('files: a component only one side exports is a difference, one nothing uses is open', () => {
  const missing = files({ 'card.tsx': `${CARD}\n  component Badge({ n }: { n: number })\n  view <i>{n}</i>` }, { 'Card.vue': CARD });
  assert.deepEqual(verdicts(missing), { Card: 'proved', Badge: 'differs' });
  assert.match(row(missing.get('Badge'), 'Badge/exists').reason!, /React exports `Badge`; the Vue file has nothing of that name/);
  const extra = files({ 'card.tsx': CARD }, { 'Card.vue': CARD, 'Extra.vue': '  component Extra({ n }: { n: number })\n  view <i>{n}</i>' });
  assert.deepEqual(verdicts(extra), { Card: 'proved', Extra: 'open' });
});

test('files: what the output has and React only imports is said to be not compared', () => {
  const page = (from: string): string => `
    import { ${from.includes('.vue') ? 'default as Button' : 'Button'} } from '${from}'
    component Page({ label }: { label: string })
    view <main><Button label={label}/></main>`;
  const button = '    component Button({ label }: { label: string })\n    view <button>{label}</button>';
  const r = files({ 'page.tsx': page('./button') }, { 'Page.vue': page('./Button.vue'), 'Button.vue': button });
  assert.deepEqual(verdicts(r), { Page: 'proved', Button: 'open' });
  assert.match(row(r.get('Button'), 'Button/exists').reason!, /the React file of `Button` was not handed in/);
  assert.ok(r.get('Page')!.outside.some((o) => /`Button` from .* its React file was not handed in/.test(o)), told(r.get('Page')!));
  // handed in, it is compared like any other
  assert.deepEqual(verdicts(files({ 'page.tsx': page('./button'), 'button.tsx': button }, { 'Page.vue': page('./Button.vue'), 'Button.vue': button.replace('<button>', '<button type="button">') })), { Page: 'open', Button: 'differs' });
});

test('files: a private component with state got a file and a name of its own', () => {
  const item = (name: string, kind: string): string => `
    ${kind} ${name}({ label }: { label: string })
    cell on = false
    view <li data-on={on} on:click={() => $write(on, !on)}>{label}</li>`;
  const menu = (name: string): string => `
    component Menu({ label }: { label: string })
    view <ul><${name} label={label}/></ul>`;
  const react = { 'menu.tsx': `${item('Item', 'private component')}\n${menu('Item')}` };
  const good = files(react, { 'MenuItem.vue': item('MenuItem', 'component'), 'Menu.vue': `    import MenuItem from './MenuItem.vue'\n${menu('MenuItem')}` });
  assert.deepEqual(verdicts(good), { Item: 'proved', Menu: 'proved' }, [...good.values()].map(told).join('\n'));
  const bad = files(react, { 'MenuItem.vue': item('MenuItem', 'component').replace('!on)', 'true)'), 'Menu.vue': `    import MenuItem from './MenuItem.vue'\n${menu('MenuItem')}` });
  assert.deepEqual(verdicts(bad), { Item: 'differs', Menu: 'open' });
});

test('files: a table that moved to a file of its own, and one that changed on the way', () => {
  const view = '    component Tag({ size }: { size: string })\n    view <i class={sizes[size]}/>';
  const react = { 'tag.tsx': `    module const sizes = { sm: 'a', lg: 'b' }\n${view}` };
  const moved = (table: string): Record<string, string> => ({ 'sizes.ts': `    module export const sizes = ${table}`, 'Tag.vue': `    import { sizes } from './sizes'\n${view}` });
  assert.deepEqual(verdicts(files(react, moved("{ sm: 'a', lg: 'b' }"))), { Tag: 'proved' });
  const r = files(react, moved("{ sm: 'a', lg: 'c' }")).get('Tag');
  assert.equal(r?.verdict, 'differs');
  assert.match(row(r, 'Tag/module/sizes').reason!, /`sizes` is .*'b'.* in React and .*'c'.* in the Vue file/);
  assert.equal(row(r, 'Tag/module/sizes').output?.file, 'sizes.ts');
});

test('files: two files each have a helper of the same name', () => {
  const part = (name: string, cut: number): string => `    module const short = (s) => s.slice(0, ${cut})\n    component ${name}({ text }: { text: string })\n    view <i>{short(text)}</i>`;
  const react = { 'a.tsx': part('A', 3), 'b.tsx': part('B', 5) };
  assert.deepEqual(verdicts(files(react, { 'A.vue': part('A', 3), 'B.vue': part('B', 5) })), { A: 'proved', B: 'proved' });
  // B with the helper of A: its name is right and what it does is not
  assert.deepEqual(verdicts(files(react, { 'A.vue': part('A', 3), 'B.vue': part('B', 3) })), { A: 'proved', B: 'differs' });
});

test('files: a component read in place brings the helpers of its own file', () => {
  const badge = (cut: number): string => `    module const short = (s) => s.slice(0, ${cut})\n    private component Badge({ text }: { text: string })\n    view <u>{short(text)}</u>\n    component Tag({ text }: { text: string })\n    view <i><Badge text={text}/></i>`;
  const flat = (cut: number): string => `    module const short = (s) => s.slice(0, ${cut})\n    component Tag({ text }: { text: string })\n    view <i><u>{short(text)}</u></i>`;
  assert.deepEqual(verdicts(files({ 'tag.tsx': badge(3) }, { 'Tag.vue': flat(3) })), { Tag: 'proved' });
  assert.notEqual(files({ 'tag.tsx': badge(3) }, { 'Tag.vue': flat(4) }).get('Tag')?.verdict, 'proved');
});

test('files: a helper only one side has is read where it is used', () => {
  const react = { 'a.tsx': "    component A({ n }: { n: number })\n    view <i class={n > 2 ? 'many' : 'few'}/>" };
  const vue = (limit: number): Record<string, string> => ({ 'A.vue': `    module const tone = (n) => n > ${limit} ? 'many' : 'few'\n    component A({ n }: { n: number })\n    view <i class={tone(n)}/>` });
  assert.deepEqual(verdicts(files(react, vue(2))), { A: 'proved' });
  assert.deepEqual(verdicts(files(react, vue(3))), { A: 'differs' });
});

test('files: a helper of one side that the other one imports from elsewhere is no example of a difference', () => {
  const button = (call: string): string => `    component A({ n, onPick }: { n: number; onPick: (n: number) => void })\n    view <i data-x={${call}} on:click={() => onPick(${call})}/>`;
  const react = { 'a.tsx': `    import { near } from 'near-lib'\n${button('near(n)')}` };
  const own = { 'A.vue': `    module const near = (v) => Math.min(9, v)\n${button('near(n)')}` };
  assert.deepEqual(verdicts(files(react, own)), { A: 'open' });
  // a function under another name has nothing to do with it
  assert.deepEqual(verdicts(files(react, { 'A.vue': `    module const far = (v) => Math.min(9, v)\n${button('far(n)')}` })), { A: 'differs' });
});

test('files: a module name that is written again is never worked out', () => {
  const text = (start: number): string => `    module let count = ${start}\n    component A({ n }: { n: number })\n    view <i data-x={count} on:click={() => { count = n }}/>`;
  assert.notEqual(files({ 'a.tsx': text(0) }, { 'A.vue': text(1) }).get('A')?.verdict, 'proved');
});

test('files: code a reader did not read keeps everything it could touch open', () => {
  const r = files({ 'card.tsx': CARD }, { 'Card.vue': `  unread a directive the checker does not know\n${CARD}` }).get('Card');
  assert.equal(r?.verdict, 'open');
  assert.match(row(r, 'Card/unread/output 0').reason!, /the Vue file has code that was not read: a directive/);
});

test('files: what a file does when it is loaded', () => {
  const start = '    module registerIcons()\n';
  const [with_, without] = [start + CARD.replaceAll('\n  ', '\n    '), CARD];
  assert.deepEqual(verdicts(files({ 'card.tsx': with_ }, { 'Card.vue': with_ })), { Card: 'proved' });
  assert.deepEqual(verdicts(files({ 'card.tsx': with_ }, { 'Card.vue': without })), { Card: 'open' });
});

test('files: a style sheet only the output has is not read, so it stays open', () => {
  const r = files({ 'card.tsx': CARD }, { 'Card.vue': `${CARD}\n  style .card { color: red }` }).get('Card');
  assert.equal(r?.verdict, 'open');
  assert.match(row(r, 'Card/module/styles').reason!, /the Vue file has a style sheet of its own/);
});

test('files: the output has to be another framework', () => {
  assert.throws(() => prove([unit('react', CARD)], [unit('react', CARD)]), /none were given/);
  assert.throws(() => prove([unit('react', CARD)], []), /none were given/);
});

test('files: what a parent writes inside a component that hands all its other props on needs a place in the output', () => {
  const badge = (type: string): string => `
    component Tag({ n, ...more }: ${type})
    view <kbd data-n={n} {...more}/>`;
  const withPlace = `
    component Tag({ n, children, ...more }: { n: number; children?: ReactNode })
    view <kbd data-n={n} {...more}>{children}</kbd>`;
  const verdict = (type: string, output = badge(type)): string => {
    const r = files({ 'tag.tsx': badge(type) }, { 'Tag.vue': output }).get('Tag')!;
    if (r.verdict === 'open') assert.match(r.obligations.find((o) => o.verdict === 'open')!.reason!, /do not say whether a parent may write anything/);
    return r.verdict;
  };
  const any = '{ n: number } & HTMLAttributes<HTMLElement>';
  assert.equal(verdict(any), 'differs');
  assert.equal(verdict(any, withPlace), 'proved');
  // the type names every prop, and `children` is none of them
  assert.equal(verdict('{ n: number }'), 'proved');
  assert.equal(verdict("{ n: number } & Omit<HTMLAttributes<HTMLElement>, 'children' | 'title'>"), 'proved');
  // a type of another file may have it
  assert.equal(verdict('{ n: number } & Common'), 'open');
});

test('files: a private component the checker cannot read in place leaves the part open, and is no proof and no difference', () => {
  const page = (shown: string): string => `
    private component Cell({ wide, ...more }: { wide?: boolean } & HTMLAttributes<HTMLTableCellElement>)
    view <td data-wide={wide} {...more}/>
    component Page({ n }: { n: number })
    view <table>${shown}</table>`;
  for (const [shown, verdict] of [['<td>{n}</td>', 'open'], ['<td/>', 'open'], ['', 'differs']] as const) {
    const r = files({ 'page.tsx': page('<Cell>{n}</Cell>') }, { 'Page.vue': `component Page({ n }: { n: number })\nview <table>${shown}</table>` }).get('Page')!;
    assert.equal(r.verdict, verdict, told(r));
  }
});
