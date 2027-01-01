import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as t from '@babel/types';
import { compared } from '../any/proof.js';
import { compileFile } from '../pipeline.js';
import { readReact } from '../readers/react/index.js';
import { walk } from './names.js';
import { sidesOf, type Pattern, type Sides } from './pattern.js';
import { applyRules, fill } from './rewrite.js';
import type { Hole, Rule, ValueType } from './rule.js';

/**
 * What has to hold for a rule to be right wherever it applies. Its holes are filled with code that is as good as any: each
 * reads a prop of its own and every name it may use, and shows them, so losing, swapping or repeating one is seen. The
 * component this makes is rewritten by the rule and converted, and Proof compares the result with the component as it was.
 */
export interface Model {
  /** what is special about it: `three in each run`, `none in $$before` */
  about: string;
  from: string;
  /** null when the rule does not apply to it, for the reason in `not` */
  to: string | null;
  not?: string;
  parts: string;
}
export interface Judged {
  proved: boolean;
  /** why not, in a sentence */
  reason?: string;
  model?: Model;
}

/** A part for each hole, so that a mix-up shows; each shows everything it is given. */
const partsFile = (names: readonly string[]): string =>
  names.map((name, i) => `export function ${name}(props: { now?: unknown; a?: unknown; b?: unknown; c?: unknown; value?: unknown }) { return <i title={String(props.now)} id="${i}">{String(props.a)}{String(props.b)}{String(props.c)}{String(props.value)}</i>; }\n`).join('');
const CONFIG = '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "module": "esnext", "moduleResolution": "bundler", "target": "es2022" } }';
/** The models of a rule, each a component with what the rule is for in it. */
export function modelsOf(sides: Sides): Model[] {
  const runs = Object.keys(sides.rule.holes).filter((h) => h.startsWith('$$'));
  // one of everything, enough of each run for its order to show, and each run that may be empty without anything in it
  const usual: Filling = { of: () => 1, shape: () => 0 };
  const fillings: (Filling & { about: string })[] = [{ ...usual, about: '' }];
  if (runs.length) fillings.push({ ...usual, about: 'with three in each run', of: () => 3 });
  for (const hole of runs) if (!sides.rule.holes[hole]!.some) fillings.push({ ...usual, about: `with none in ${hole}`, of: (h) => (h === hole ? 0 : 1) });
  // a value of a kind is written in more than one way, and what holds for one of them need not hold for the next
  for (const [hole, { type }] of Object.entries(sides.rule.holes)) {
    if (type) SHAPES[type].slice(1).forEach(({ about }, i) => fillings.push({ ...usual, about: `with ${about} for ${hole}`, shape: (h) => (h === hole ? i + 1 : 0) }));
  }
  return fillings.map(({ about, ...filling }) => {
    const { from, parts } = modelOf(sides, filling);
    let not: string | undefined;
    const after = applyRules(from, 'Rule.tsx', [sides], (reason) => (not ??= reason));
    return { about, from, parts, to: after?.code ?? null, ...(after || not === undefined ? {} : { not }) };
  });
}

/** How the holes of one model are filled. */
interface Filling {
  /** how many there are in a run */
  of: (hole: string) => number;
  /** which way of writing a value of its kind stands in a hole, by its place in `SHAPES` */
  shape: (hole: string) => number;
}

function modelOf({ rule, from }: Sides, { of: lengthOf, shape }: Filling): { from: string; parts: string } {
  const props = new Map<string, string>();
  const prop = (name: string, type = 'any'): string => {
    if (!props.has(name) || type !== 'any') props.set(name, type);
    return name;
  };
  const plain = (hole: string): string => hole.replace(/^\$+/, '');
  const parts = new Set(['Seen']);
  const part = (name: string): string => (parts.add(name), name);
  const declaredInFrom = new Set(from.spots.filter((s) => s.form === 'declared').map((s) => s.hole));
  const nameOf = (hole: string): string => {
    if (declaredInFrom.has(hole)) return plain(hole);
    return from.spots.some((s) => s.hole === hole && s.form === 'tag') ? 'Seen' : prop(plain(hole));
  };
  const lists = listsIn(from);
  /** the names a run of statements declares in the models */
  const made = (hole: string): string[] => (from.spots.some((s) => s.hole === hole && s.rendering) ? Array.from({ length: lengthOf(hole) }, (_, i) => `${plain(hole)}Made${i + 1}`) : []);
  const readable = (about: Hole): string[] => (about.uses ?? []).flatMap((u) => (rule.holes[u]!.is === 'name' ? [nameOf(u)] : made(u)));

  const textsOf = (hole: string): string[] => {
    const about = rule.holes[hole]!;
    const own = plain(hole);
    const all = readable(about);
    // a name that holds markup can only be shown; anything else is read
    const markup = all.filter((n) => Object.entries(rule.holes).some(([h, a]) => a.holds === 'node' && nameOf(h) === n));
    const reads = all.filter((n) => !markup.includes(n));
    const shown = reads.slice(0, 3).map((n, i) => ` ${'abc'[i]}={${n}}`).join('');
    const its = `${own.charAt(0).toUpperCase()}${own.slice(1)}Part`;
    const seen = (now: string, more = '', tag = its): string => (markup.length ? `<section${more} title={${now}}>{${markup.join('}{')}}${reads.length ? `<${part(tag)} now={${now}}${shown} />` : ''}</section>` : `<${part(tag)}${more} now={${now}}${shown} />`);
    const count = hole.startsWith('$$') ? lengthOf(hole) : 1;
    const each = <T>(make: (i: number, now: string) => T): T[] => Array.from({ length: count }, (_, i) => make(i, count > 1 ? `${own}Now${i + 1}` : `${own}Now`));
    switch (about.is) {
      case 'name':
        return [nameOf(hole)];
      case 'value':
        return [valueOf(about.type, prop(`${own}Now`, !reads.length && !about.type && lists.has(hole) ? 'any[]' : 'any'), reads, prop, shape(hole))];
      case 'values':
        if (about.lists) return [...new Set(about.lists.flatMap((l) => textsOf(l).flatMap((code) => [...props.keys()].filter((p) => new RegExp(`\\b${p}\\b`).test(code)))))];
        return each((_, now) => valueOf(undefined, prop(now), reads, prop));
      case 'element':
        return [seen(prop(`${own}Now`))];
      case 'node':
        return [`(${prop(`${own}On`)} ? ${seen(prop(`${own}Now`))} : ${prop(`${own}Text`)})`];
      case 'nodes':
        return each((i, now) => seen(prop(now), ` key="${i + 1}"`, i % 2 ? `Other${its}` : its));
      case 'attributes':
        return each((i, now) => `${['title', 'lang', 'id'][i]}={${prop(now)}}`);
      case 'statements':
        return made(hole).length || !count
          ? made(hole).map((name, i) => `const ${name} = ${valueOf(undefined, prop(`${own}Now${i + 1}`), reads, prop)};`)
          : each((_, now) => `${prop(`${own}Do`)}(${[prop(now), ...reads].join(', ')});`);
    }
  };

  const body = fill(from, [], (spot) => textsOf(spot.hole));
  let shown: string;
  if (rule.on === 'expression') shown = rule.gives === 'node' ? `return <div>{${body}}</div>;` : `return <Seen value={${body}} />;`;
  else {
    // what the code after the pattern may still read is read by it
    const after = Object.entries(rule.holes).flatMap(([hole, about]) => (about.holds ? [about.holds === 'node' ? `{${plain(hole)}}` : `<Seen value={${plain(hole)}} />`] : []));
    const beside = from.roots.flatMap((r) => (t.isExpressionStatement(r) && t.isIdentifier(r.expression) && rule.holes[r.expression.name]?.is === 'statements' ? made(r.expression.name) : []));
    shown = `${body}\n  return <div>${after.join('')}${beside.map((n) => `<Seen value={${n}} />`).join('')}</div>;`;
  }
  const react = [...new Set([...from.outside.keys()])].filter((n) => /^(?:use[A-Z]|Fragment$|Children$|memo$|forwardRef$|cloneElement$|createElement$|isValidElement$|startTransition$)/.test(n));
  const code = `${react.length ? `import { ${react.join(', ')} } from 'react';\n` : ''}import { ${[...parts].join(', ')} } from './parts';
export default function Rule({ ${[...props.keys()].join(', ')} }: { ${[...props].map(([name, type]) => `${name}: ${type}`).join('; ')} }) {
  ${shown}
}
export const all = [${[...parts].join(', ')}];
`;
  return { from: code, parts: partsFile([...parts]) };
}

/** The holes something is asked of that only a list can do: React would fail on anything else there. */
function listsIn(pattern: Pattern): Set<string> {
  const found = new Set<string>();
  for (const root of pattern.roots) {
    walk(root, (n) => {
      if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && t.isIdentifier(n.object) && t.isIdentifier(n.property) && !n.computed && ONLY_LISTS.has(n.property.name)) found.add(n.object.name);
      if (t.isForOfStatement(n) && t.isIdentifier(n.right)) found.add(n.right.name);
    });
  }
  return found;
}
const ONLY_LISTS: ReadonlySet<string> = new Set('map flatMap filter forEach reduce some every find findIndex join'.split(' '));

type Prop = (name: string, type?: string) => string;
interface Shape {
  /** what is special about it, for whoever is told that a rule fails on it; the first one is the usual one */
  about: string;
  /** `at`: what the code reads. `now` and `reads`: the same as a prop and names. */
  code: (from: { at: string; now: string; reads: readonly string[]; prop: Prop }) => string;
}

/**
 * The ways a value of each kind is written that a rule could tell apart: together they stand for everything `isOfType`
 * (match.ts) takes for that kind. A function takes whatever it is called with and hands it on, so one that is called with less,
 * or in another order, shows. A list has two in it, nothing, one, or as many as another list.
 */
const SHAPES: Readonly<Record<ValueType, readonly Shape[]>> = {
  string: [{ about: 'text', code: ({ at }) => `\`\${${at}}\`` }],
  number: [
    { about: 'a length', code: ({ at }) => `${at}.length` },
    { about: 'a number below one', code: () => '0.5' },
  ],
  boolean: [{ about: 'a choice', code: ({ at }) => `!${at}` }],
  array: [
    { about: 'two values', code: ({ at, now, prop }) => `[${at}, ${prop(`${now}Too`)}]` },
    { about: 'an empty list', code: () => '[]' },
    { about: 'a list of one', code: ({ at }) => `[${at}]` },
    { about: 'a list of any length', code: ({ now, prop }) => `[...${prop(`${now}All`, 'any[]')}]` },
  ],
  function: [{ about: 'a function', code: ({ now, reads, prop }) => `(...given: any[]) => ${prop(`${now}Do`)}(${[now, ...reads, '...given'].join(', ')})` }],
};

/** Code of a kind that reads a prop and every name it may use. */
function valueOf(type: ValueType | undefined, now: string, reads: readonly string[], prop: Prop, shape = 0): string {
  const at = `${now}${reads.map((r) => `[${r}]`).join('')}`;
  return type ? SHAPES[type][shape]!.code({ at, now, reads, prop }) : at;
}

/** Judges a rule by its models. A rule is right only when every one is proved: what cannot be decided is not enough. */
export async function judge(rule: Rule, signal?: AbortSignal): Promise<Judged> {
  const sides = sidesOf(rule);
  for (const model of modelsOf(sides)) {
    const about = model.about ? `, ${model.about}` : '';
    if (model.to === null) return { proved: false, model, reason: `The rule does not apply to the component made from its own "from"${about}: ${model.not ?? 'nothing in it is like the pattern.'}` };
    const root = await mkdtemp(join(tmpdir(), 'morph-rule-'));
    try {
      await mkdir(join(root, 'src'));
      await Promise.all([writeFile(join(root, 'tsconfig.json'), CONFIG), writeFile(join(root, 'src/parts.tsx'), model.parts), writeFile(join(root, 'src/Rule.tsx'), model.to)]);
      const { targets } = await compileFile(join(root, 'src/Rule.tsx'), { root, targets: ['vue'], typecheck: false, ...(signal ? { signal } : {}) });
      const [vue] = targets;
      const refused = vue?.diagnostics.find((d) => d.severity === 'error');
      if (!vue || refused) return { proved: false, model, reason: `Morph cannot convert what the rule writes${about}: ${refused?.message ?? 'no result'}` };
      const react = new Map([['src/Rule.tsx', model.from], ['src/parts.tsx', model.parts]]);
      const proof = await compared([...react].map(([file, code]) => readReact({ file, code, files: react })), 'vue', vue.files);
      const component = proof?.components.find((c) => c.component === 'Rule');
      if (component?.verdict === 'proved') continue;
      const part = component?.parts.find((p) => p.verdict === 'differs') ?? component?.parts.find((p) => p.verdict !== 'proved');
      return { proved: false, model, reason: `${component?.verdict === 'differs' ? 'The two sides are not the same' : 'It could not be proved that the two sides are the same'}${about}: ${part ? `${part.what}. ${part.reason ?? ''}`.trim() : 'there is no proof of it.'}` };
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
  return { proved: true };
}
