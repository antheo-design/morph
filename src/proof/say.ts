import type { Facts } from './facts.js';
import { START } from './follow.js';
import type { Outcome } from './state.js';
import { isSpread, partsOf, type Sym, type Term } from './term.js';

/** Longest piece of code quoted in a sentence. */
const LONGEST = 70;

const TIGHT: Record<string, number> = { '??': 1, '||': 2, '&&': 3, '===': 6, '==': 6, '<': 7, '<=': 7, in: 7, instanceof: 7, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10, '**': 11 };

/** A term as the code a developer would write for it. */
export function code(x: Term): string {
  return write(x, 0);
}

function write(x: Term, around: number): string {
  const wrap = (own: number, text: string): string => (own < around ? `(${text})` : text);
  switch (x.t) {
    case 'const':
      return typeof x.value === 'string' ? `'${x.value.replace(/\n/g, '\\n')}'` : typeof x.value === 'bigint' ? `${x.value}n` : String(x.value);
    case 'sym':
      return symbol(x);
    case 'glue':
      return `'${x.parts.map((p) => (p.t === 'const' ? String(p.value) : `\${${write(p, 0)}}`)).join('')}'`;
    case 'choice': {
      if (x.no === x.test) return wrap(3, `${write(x.test, 3)} && ${write(x.yes, 4)}`);
      if (x.yes === x.test) return wrap(2, `${write(x.test, 2)} || ${write(x.no, 3)}`);
      if (x.test.t === 'op' && x.test.op === 'nil' && x.no === x.test.args[0]) return wrap(1, `${write(x.no, 1)} ?? ${write(x.yes, 2)}`);
      if (x.yes.t === 'const' && x.yes.value === false && x.no.t === 'const' && x.no.value === true) return `!${write(x.test, 12)}`;
      if (x.yes.t === 'const' && x.yes.value === true && x.no.t === 'const' && x.no.value === false) return `!!${write(x.test, 12)}`;
      return wrap(0.5, `${write(x.test, 1)} ? ${write(x.yes, 0.5)} : ${write(x.no, 0.5)}`);
    }
    case 'get':
      return x.key.t === 'const' && typeof x.key.value === 'string' && /^[\w$]+$/.test(x.key.value) ? `${write(x.object, 13)}.${x.key.value}` : `${write(x.object, 13)}[${write(x.key, 0)}]`;
    case 'call': {
      const args = `(${x.args.map((a) => write(a, 0)).join(', ')})`;
      if (x.self) return `${write(x.self, 13)}.${x.fn.t === 'const' ? String(x.fn.value).replace(/[!=]$/, '') : write(x.fn, 13)}${args}`;
      return x.fn.t === 'closure' && !x.fn.closure.name ? '(() => …)()' : `${write(x.fn, 13)}${args}`;
    }
    case 'list':
      return `[${x.items.map((i) => write(i, 0)).join(', ')}]`;
    case 'record':
      return x.entries.length ? `{ ${x.entries.map((e) => (e.key ? `${e.key.t === 'const' ? String(e.key.value) : `[${write(e.key, 0)}]`}: ${write(e.value, 0)}` : `...${write(e.value, 0)}`)).join(', ')} }` : '{}';
    case 'lambda':
      return `(${Array.from({ length: x.params }, (_, i) => `v${i || ''}`).join(', ')}) => ${write(x.body, 0.5)}`;
    case 'closure':
      return x.closure.name ?? 'a function';
    case 'op': {
      const [a, b] = x.args as [Term, Term];
      if (isSpread(x)) return `...${write(a, 0)}`;
      if (x.op === 'nil') return wrap(6, `${write(a, 6)} == null`);
      if (x.op === 'neg' || x.op === 'plus' || x.op === '~') return `${x.op === 'neg' ? '-' : x.op === 'plus' ? '+' : '~'}${write(a, 12)}`;
      if (x.op === 'typeof' || x.op === 'void') return `${x.op} ${write(a, 12)}`;
      if (x.op === 'throws') return 'an error';
      if (x.op === 'without') return `${write(a, 13)} without ${x.args.slice(1).map((p) => write(p, 0)).join(', ')}`;
      const own = TIGHT[x.op] ?? 5;
      return wrap(own, `${write(a, own)} ${x.op} ${write(b, own + 1)}`);
    }
  }
}

function symbol(x: Sym): string {
  switch (x.role) {
    case 'event':
      return 'event';
    case 'arg':
      return x.name === 'node' ? 'the element' : `argument ${Number(x.name.split('.')[1]) + 1}`;
    case 'bound':
      return `v${Number(x.name.split('.')[1]) || ''}`;
    case 'item':
      return 'item';
    case 'index':
      return 'index';
    case 'result':
      return 'the result';
    case 'made':
      return 'the object';
    case 'error':
      return 'the error';
    case 'fails':
      return 'the call fails';
    case 'loop-end':
      return 'the loop ends early';
    case 'import':
      return x.name.slice(x.name.lastIndexOf('#') + 1);
    case 'element':
    case 'box':
      return `${x.name}.current`;
    case 'local':
      return 'a local value';
    case 'global':
      return NEUTRAL[x.name] ?? x.name;
    default:
      return x.moment === START ? `${x.name} at the start` : x.moment.startsWith('kept until') ? `${x.name} from before` : x.name;
  }
}

/** What the form's own calls are called where the developer meets them. */
const NEUTRAL: Record<string, string> = { $afterView: 'nextTick', $text: 'String', $class: 'classes', $style: 'styles', $merge: 'attributes', $items: 'items', $composing: 'isComposing', $looseEqual: 'looseEqual', $looseNumber: 'looseToNumber' };

/** Code in quotes, cut when it is long. */
export function quote(x: Term | string): string {
  const text = (typeof x === 'string' ? x : code(x)).replace(/\s+/g, ' ');
  return `\`${text.length > LONGEST ? `${text.slice(0, LONGEST - 1)}…` : text}\``;
}

/** What one step of a run does, as the rest of a sentence that starts with the file (`React …`). */
export function does(o: Outcome): string {
  switch (o.kind) {
    case 'call': {
      const args = o.args.map((a) => (a.t === 'closure' && !a.closure.name ? '…' : code(a))).join(', ');
      if (o.built) return `builds ${quote(`new ${code(o.fn).replace(/^new /, '')}(${args})`)}`;
      return `calls ${quote(o.self ? `${code(o.self)}.${o.fn.t === 'const' ? String(o.fn.value) : code(o.fn)}(${args})` : `${code(o.fn)}(${args})`)}`;
    }
    case 'set':
      return o.value ? `sets ${quote(`${code(o.object)}.${o.key.t === 'const' ? String(o.key.value) : `[${code(o.key)}]`}`)} to ${quote(o.value)}` : `deletes a member of ${quote(o.object)}`;
    case 'await':
      return `waits for ${quote(o.value)}`;
    case 'make':
      return `makes ${quote(o.value)}`;
    case 'spawn':
      return `starts ${o.closure.name ? quote(o.closure.name) : 'an async function'} without waiting for it`;
    case 'loop':
      return o.over ? `goes over ${quote(o.over)}` : 'runs a loop';
  }
}

/** The conditions of a path in words, the last ones first, at most `most`. */
export function when(facts: Facts, most = 2): string {
  const said = facts.literals
    .filter((l) => !(l.term.t === 'sym' && (l.term.role === 'fails' || l.term.role === 'loop-end')))
    .filter((l) => l.truth || !(l.term.t === 'op' && l.term.op === 'nil'))
    .slice(-most)
    .map((l) => condition(l.term, l.truth));
  return said.length ? ` when ${said.join(' and ')}` : '';
}

function condition(x: Term, truth: boolean): string {
  if (x.t === 'op' && x.op === 'nil') return `${quote(x.args[0]!)} is ${truth ? 'missing' : 'there'}`;
  if (x.t === 'op' && x.op === '===') {
    const [a, b] = x.args as [Term, Term];
    const [what, value] = a.t === 'const' ? [b, a] : [a, b];
    return `${quote(what)} is ${truth ? '' : 'not '}${quote(value)}`;
  }
  // a comparison is true or false; anything else is only asked whether it counts as true
  const word = x.t === 'op' ? (truth ? 'true' : 'false') : truth ? 'truthy' : 'falsy';
  return `${quote(x)} is ${word}`;
}

/** State a term holds from another moment than the start of the turn. */
export function laterParts(x: Term, out: Sym[] = [], seen = new Set<Term>()): Sym[] {
  if (seen.has(x)) return out;
  seen.add(x);
  if (x.t === 'sym' && x.moment !== '' && ['cell', 'prop', 'context', 'hook', 'rest'].includes(x.role)) out.push(x);
  for (const p of partsOf(x)) laterParts(p, out, seen);
  return out;
}
