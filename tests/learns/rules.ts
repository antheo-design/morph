import type { Hole, Rule, ValueType } from '../../src/learns/rule.js';

const rule = (name: string, on: Rule['on'], gives: Rule['gives'], from: string, to: string, holes: Readonly<Record<string, Hole>>): Rule => ({ format: 'antheo-rule', version: 1, name, why: `${name}, for the tests`, on, ...(gives ? { gives } : {}), from, to, holes });
const ROW = { $list: { is: 'value' }, $item: { is: 'name' }, $index: { is: 'name' }, $$before: { is: 'statements', uses: ['$item', '$index'] }, $$parts: { is: 'nodes', some: true, uses: ['$item', '$index', '$$before'] } } as const;

/** Rows that are lists: React shows a list of lists, and the other frameworks' loops want one thing for each row. */
export const ROWS = rule('rows-of-parts', 'expression', 'node', '$list.map(($item, $index) => { $$before; return [...$$parts]; })', '$list.map(($item, $index) => { $$before; return <Fragment key={$index}>{$$parts}</Fragment>; })', ROW);

/** Markup that is wrapped under a condition, in the same variable. */
export const WRAPPED = rule('wrapped-if', 'statements', undefined, 'let $x = $inner; if ($test) $x = $wrapped;', 'const inside = $inner; const $x = $test ? $wrapped(inside) : inside;', {
  $x: { is: 'name', holds: 'node' },
  $inner: { is: 'node' },
  $test: { is: 'value' },
  $wrapped: { is: 'element', uses: ['$x'] },
});

/** Markup that is one of two things. */
export const PICKED = rule('picked-if', 'statements', undefined, 'let $x; if ($test) $x = $a; else $x = $b;', 'const $x = $test ? $a : $b;', { $x: { is: 'name', holds: 'node' }, $test: { is: 'value' }, $a: { is: 'node' }, $b: { is: 'node' } });

/** An effect whose list names everything it reads, once each. */
export const TWICE = rule('dependency-twice', 'statements', undefined, 'useEffect(() => { $$steps; }, [$a, $a]);', 'useEffect(() => { $$steps; }, [$a]);', { $$steps: { is: 'statements' }, $a: { is: 'value' } });

export const RIGHT = [ROWS, WRAPPED, PICKED, TWICE];

const KEYED = '{$list.map(($item, $index) => { return <Fragment key={$index}>{$$parts}</Fragment>; })}</ul>';
const LISTED = '{$list.map(($item, $index) => { return [...$$parts]; })}</ul>';
const ROWS_IN = { $list: { is: 'value' }, $item: { is: 'name' }, $index: { is: 'name' }, $$parts: { is: 'nodes', some: true, uses: ['$item', '$index'] } } as const;
/** A list in an element with a handler, `handler` standing for what becomes of that. */
const handled = (name: string, handler: string): Rule => rule(name, 'expression', 'node', `<ul onClick={$f}>${LISTED}`, `<ul onClick={${handler}}>${KEYED}`, { ...ROWS_IN, $f: { is: 'value', type: 'function' } });
/** An element that shows something for a value of a kind. */
const shown = (name: string, type: ValueType, from: string, to: string): Rule => rule(name, 'expression', 'node', `<ul>{${from}}</ul>`, `<ul>{${to}}</ul>`, { $v: { is: 'value', type }, $x: { is: 'node' } });

/** Rules about a value of a kind that are right whatever value of it is given. */
export const RIGHT_OF_KIND = [handled('handler-kept', '$f'), shown('list-counted', 'array', '$v.length === 0 ? "none" : $x', '$v.length !== 0 ? $x : "none"')];

/** Rules that are right for the value one would think of first, and wrong for another of the same kind. */
export const WRONG_OF_KIND = [
  handled('handler-without-its-event', '() => $f()'),
  shown('list-never-empty', 'array', '$v.length === 0 ? "none" : $x', '$v && $x'),
  shown('list-of-two', 'array', '$v.length > 1 ? $x : "short"', '$v ? $x : "short"'),
  shown('list-of-one-at-least', 'array', '$v.length >= 1 ? $x : "none"', '$v ? $x : "none"'),
  shown('number-is-whole', 'number', '$v >= 1 ? $x : "none"', '$v > 0 ? $x : "none"'),
  shown('text-is-there', 'string', '$v ? $x : "none"', '$v !== null ? $x : "none"'),
];

/** Wrong rules, each wrong in one way that is easy to write and hard to see, with what is said about it. */
export const WRONG: readonly { rule: Rule; says: RegExp }[] = [
  // reads well, and leaves out the first row
  { rule: { ...ROWS, name: 'rows-lost', to: '$list.map(($item, $index) => { $$before; return <Fragment key={$index}>{$$parts}</Fragment>; }).slice(1)' }, says: /not the same|could not be proved|cannot convert/ },
  { rule: rule('rows-from-the-end', 'expression', 'node', ROWS.from, '$list.toReversed().map(($item, $index) => { $$before; return <Fragment key={$index}>{$$parts}</Fragment>; })', ROW), says: /not the same|could not be proved|cannot convert/ },
  { rule: rule('rows-by-one', 'expression', 'node', ROWS.from, '$list.map(($item, place) => { const $index = place + 1; $$before; return <Fragment key={place}>{$$parts}</Fragment>; })', ROW), says: /not the same|could not be proved|cannot convert/ },
  { rule: { ...WRAPPED, name: 'wrapped-always', to: 'const inside = $inner; const $x = $test ? $wrapped(inside) : $wrapped(inside);' }, says: /not the same/ },
  { rule: { ...WRAPPED, name: 'wrapped-other-way', to: 'const inside = $inner; const $x = $test ? inside : $wrapped(inside);' }, says: /not the same/ },
  { rule: { ...PICKED, name: 'picked-other-way', to: 'const $x = $test ? $b : $a;' }, says: /not the same/ },
  { rule: rule('effect-every-time', 'statements', undefined, 'useEffect(() => { $$steps; }, [$a]);', 'useEffect(() => { $$steps; });', { $$steps: { is: 'statements' }, $a: { is: 'value' } }), says: /"to"/ },
  { rule: rule('effect-forgets', 'statements', undefined, 'const $v = $b; useEffect(() => { $$steps; }, [$a, $v]);', 'const $v = $b; useEffect(() => { $$steps; }, [$a]);', { $$steps: { is: 'statements', uses: ['$v'] }, $a: { is: 'value' }, $b: { is: 'value' }, $v: { is: 'name', holds: 'value' } }), says: /not the same|could not be proved/ },
  // `$$one` may do something, so what comes after it may not come before it
  { rule: rule('truth-lost', 'expression', 'value', '$a || $b', '$a ?? $b', { $a: { is: 'value' }, $b: { is: 'value' } }), says: /not the same|could not be proved/ },
  { rule: rule('order-lost', 'statements', undefined, 'useEffect(() => { $$one; $$two; }, []);', 'useEffect(() => { $$two; $$one; }, []);', { $$one: { is: 'statements' }, $$two: { is: 'statements' } }), says: /another order|nothing in it is like/ },
];
