import * as t from '@babel/types';
import type { FormStep } from '../form/types.js';
import { type Bench, says } from './bench.js';
import { partsTaken } from './declarations.js';
import { bare } from './forms.js';
import { KIND, kindsOf } from './kinds.js';
import { type Asked, type Kit, Unfollowed } from './kit.js';
import { code, quote } from './say.js';
import { open } from './sheet.js';
import { isSpread, type Term } from './term.js';

type CellStep = Extract<FormStep, { kind: 'cell' }>;

/** Where an object may come from: out of state that wraps it, or from anywhere else, where it is itself. */
interface Origin {
  wrapped: ReadonlySet<string>;
  itself: boolean;
}
const NOWHERE: Origin = { wrapped: new Set(), itself: false };
const ITSELF: Origin = { wrapped: new Set(), itself: true };
const both = (all: readonly Origin[]): Origin => ({ wrapped: new Set(all.flatMap((o) => [...o.wrapped])), itself: all.some((o) => o.itself) });

/** Methods that give one of the items of a list, and those that give a list with the same items in it. */
const GIVES_ITEM = /^(find|findLast|at|pop|shift)$/;
const SAME_ITEMS = /^(filter|slice|toSorted|toReversed|toSpliced|with|concat|flat|sort!|reverse!|splice!|push!|unshift!)$/;
const FROM_LIST = new Set(['Array.from', 'Object.values']);

/**
 * State made with `$state` or `ref` gives back a proxy for a plain object or list that is put in it: a stand-in, which
 * acts like the object and is not the same one. React gives back the object itself. The forms read both as the state, so
 * all code that only looks inside is compared as it is, and this looks at the code that can tell: `selected === item`,
 * `list.includes(item)`, and other code that is handed the stand-in of an object it may know.
 *
 * Two stand-ins of one object are the same one, so `files.filter((f) => f !== file)` is right when `file` came out of
 * `files` too. Texts, numbers, functions, dates, files and elements are never wrapped.
 */
export function checkStandIns(b: Bench): void {
  const cells = wrapping(b);
  if (!cells.size) return;
  const { sheet, kit } = b;
  const { react, output } = says(b);
  const look = new Origins(b, new Set(cells.keys()));
  const word = isVue(b) ? { deep: 'ref', plain: 'shallowRef' } : { deep: '$state', plain: '$state.raw' };
  const say = (cell: string, id: string, what: string, reason: string): void => {
    sheet.check({ id: `state/${cell}/${id}`, about: 'state', what, output: cells.get(cell)!.at }, () => open(`${output} keeps \`${cell}\` in \`${word.deep}\`, which gives back a proxy and not the object that was put in. ${reason} \`${word.plain}\` gives back the object itself.`));
  };
  for (const asked of kit.asked.values()) {
    const { list, x, y } = asked;
    const question = list ? `whether ${quote(list)} has ${quote(y)}` : `\`${code(x)} === ${code(y)}\``;
    for (const cell of look.apart(asked)) say(cell, 'is itself', `code that asks for one very object finds it in \`${cell}\``, `So ${question} can be answered no where ${react} answers yes.`);
  }
  for (const { to, value } of kit.handedOut.values()) {
    for (const cell of look.fromOutside(value)) say(cell, 'handed out', `other code gets the very object that is in \`${cell}\``, `${quote(to)} is given that proxy for an object that came from outside, and in ${react} the object itself.`);
  }
}

/** The name a type is declared under. */
const declaredNames = (s: t.Statement): string[] => {
  const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
  return t.isTSTypeAliasDeclaration(d) || t.isTSInterfaceDeclaration(d) || t.isTSEnumDeclaration(d) || t.isClassDeclaration(d) ? (t.isIdentifier(d.id) ? [d.id.name] : []) : [];
};

const isVue = (b: Bench): boolean => b.link.b.scope.file.unit.source === 'vue';

/** The state of the output that wraps what is put in it, by the name both sides know it by: its own, and what its hooks give. */
function wrapping({ link, project }: Bench): Map<string, CellStep> {
  const { scope } = link.b;
  const out = new Map<string, CellStep>();
  for (const s of scope.steps) {
    if (s.kind === 'cell' && s.wraps) out.set(scope.common(s.name), s);
    if (s.kind !== 'hook') continue;
    const callee = bare(s.call.callee);
    const hook = t.isIdentifier(callee) ? project.output.hook(callee.name, scope.file)?.of : null;
    if (!hook?.returns) continue;
    for (const [local, part] of partsTaken(s, scope)) {
      const given = memberAt(hook.returns, part);
      const cell = t.isIdentifier(given) ? hook.steps.find((x): x is CellStep => x.kind === 'cell' && x.name === given.name && !!x.wraps && !holdsNoObject(x)) : undefined;
      if (cell) out.set(scope.common(local), { ...cell, at: s.at });
    }
  }
  return out;
}

/** State of a hook that is a text, a number, a yes or no by its type, or by its first value when it has none. The types of the component's own are asked elsewhere. */
function holdsNoObject({ type, init }: CellStep): boolean {
  const isPlain = (of: t.TSType): boolean =>
    t.isTSUnionType(of) ? of.types.every(isPlain) : t.isTSParenthesizedType(of) ? isPlain(of.typeAnnotation) : t.isTSLiteralType(of) || t.isTSStringKeyword(of) || t.isTSNumberKeyword(of) || t.isTSBooleanKeyword(of) || t.isTSNullKeyword(of) || t.isTSUndefinedKeyword(of) || t.isTSBigIntKeyword(of);
  if (type) return isPlain(type);
  const first = init && bare(init);
  return t.isStringLiteral(first) || t.isNumericLiteral(first) || t.isBooleanLiteral(first) || t.isTemplateLiteral(first);
}

/** `.selected` or `[0]` of what a hook gives, when that is written out; `''` is all of it. */
function memberAt(returns: t.Expression, part: string): t.Node | null {
  const node = bare(returns);
  if (part === '') return node;
  if (t.isArrayExpression(node)) return node.elements[Number(/^\[(\d+)\]$/.exec(part)?.[1] ?? NaN)] ?? null;
  const member = t.isObjectExpression(node) ? node.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && !p.computed && t.isIdentifier(p.key) && `.${p.key.name}` === part) : undefined;
  return member ? bare(member.value) : null;
}

/** Says of a value where the object in it comes from. */
class Origins {
  private readonly kit: Kit;
  /** Types of the two files' own, which may be called `File` and be plain objects all the same. */
  private readonly own: ReadonlySet<string>;

  constructor(
    private readonly b: Bench,
    private readonly cells: ReadonlySet<string>,
  ) {
    this.kit = b.kit;
    this.own = new Set([b.link.a.scope, b.link.b.scope].flatMap(({ file: { unit } }) => [...unit.types.flatMap(declaredNames), ...unit.imports.map((i) => i.local)]));
  }

  /** The state whose stand-in is compared with an object that is itself, so that the answer can be another one. */
  apart({ list, x, y }: Asked): ReadonlySet<string> {
    const [p, q] = [list ? this.inList(list) : this.of(x), this.of(y)];
    // Vue looks for the object as well as for its stand-in when a list or set that is itself wrapped is asked
    if (list && isVue(this.b) && (list.t === 'sym' || list.t === 'get') && this.place(list).wrapped.size) return NOWHERE.wrapped;
    return new Set([...(q.itself ? p.wrapped : []), ...(p.itself ? q.wrapped : [])]);
  }

  /** The state in a value that can hold objects this component did not make. */
  fromOutside(value: Term): string[] {
    return [...this.held(value).wrapped].filter((cell) => this.stored(cell).some((v) => this.held(v).itself));
  }

  /** What was put into a piece of state: its first value and all that is written to it. */
  private stored(cell: string): Term[] {
    const { link, items } = this.b;
    const { scope } = link.b;
    const step = scope.steps.find((s): s is CellStep => s.kind === 'cell' && scope.common(s.name) === cell);
    const unknown = this.kit.sym('result', cell);
    // the code of a hook is not looked at here
    if (!step) return [unknown];
    const out = [...(this.kit.stored.get(cell) ?? [])];
    if (step.init) {
      try {
        out.push(items.value(step.init, items.start(scope)));
      } catch (e) {
        if (!(e instanceof Unfollowed)) throw e;
        out.push(unknown);
      }
    }
    return out;
  }

  /** Every object a value holds that the code did not write out itself, at any depth. */
  private held(x: Term, depth = 0): Origin {
    if (depth > 12) return ITSELF;
    if (x.t === 'list') return both(x.items.map((i) => (isSpread(i) ? this.inList(i.args[0]!) : this.held(i, depth + 1))));
    if (x.t === 'record') return both(x.entries.map((e) => this.held(e.value, depth + 1)));
    if (x.t === 'choice') return both([this.held(x.yes, depth + 1), this.held(x.no, depth + 1)]);
    if (x.t === 'call' && x.self && x.fn.t === 'const' && SAME_ITEMS.test(String(x.fn.value))) return this.inList(x);
    const mapped = x.t === 'call' ? this.mapped(x) : null;
    return mapped ? this.held(mapped, depth + 1) : this.of(x);
  }

  /** The object a value is, if it is one a framework wraps. */
  private of(x: Term): Origin {
    if (!(kindsOf(x, this.b.declared) & KIND.object) || this.isNeverWrapped(x)) return NOWHERE;
    return x.t === 'choice' ? both([this.of(x.yes), this.of(x.no)]) : this.place(x);
  }

  private place(x: Term): Origin {
    if (x.t === 'choice') return both([this.place(x.yes), this.place(x.no)]);
    if (x.t === 'sym') {
      if ((x.role === 'cell' || x.role === 'hook') && this.cells.has(x.name)) return { wrapped: new Set([x.name]), itself: false };
      const lists = x.role === 'item' ? [this.b.rows.get(x.name), ...(this.kit.over.get(x.name) ?? [])].filter((l): l is Term => !!l) : [];
      return lists.length ? both(lists.map((l) => this.inList(l))) : ITSELF;
    }
    if (x.t === 'get') return x.object.t === 'sym' || x.object.t === 'get' ? this.place(x.object) : this.inList(x.object);
    if (x.t === 'call' && x.self && x.fn.t === 'const' && GIVES_ITEM.test(String(x.fn.value))) return this.inList(x.self);
    if (x.t === 'call' && x.fn.t === 'sym' && x.fn.name === '[nth]') return this.inList(x.args[0]!);
    return ITSELF;
  }

  /** What the items of a list are. */
  private inList(list: Term): Origin {
    if (list.t === 'const') return NOWHERE;
    if (list.t === 'choice') return both([this.inList(list.yes), this.inList(list.no)]);
    if (list.t === 'list') return both(list.items.map((i) => (isSpread(i) ? this.inList(i.args[0]!) : this.of(i))));
    const item = this.kit.get(list, this.kit.const(0));
    if (!(kindsOf(item, this.b.declared) & KIND.object) || this.isNeverWrapped(item)) return NOWHERE;
    if (list.t !== 'call') return this.place(list);
    const { self, fn, args } = list;
    if (self && fn.t === 'const' && SAME_ITEMS.test(String(fn.value))) {
      const more = args.filter((a) => a.t !== 'lambda' && a.t !== 'closure');
      return both([this.inList(self), ...more.map((a) => (fn.value === 'concat' ? this.inList(a) : this.of(a)))]);
    }
    if (!self && fn.t === 'sym' && FROM_LIST.has(fn.name) && args[0]) return this.inList(args[0]);
    const mapped = this.mapped(list);
    return mapped ? this.of(mapped) : ITSELF;
  }

  /** What `list.map(f)` gives for an item. */
  private mapped(x: Extract<Term, { t: 'call' }>): Term | null {
    const [f] = x.args;
    return x.self && x.fn.t === 'const' && x.fn.value === 'map' && f?.t === 'lambda' ? this.kit.apply(f, [this.kit.get(x.self, this.kit.const(0)), this.kit.const(0), x.self]) : null;
  }

  /** Objects of the browser and dates are never wrapped. */
  private isNeverWrapped(x: Term): boolean {
    const type = this.b.declared.type?.(x);
    const all = t.isTSUnionType(type) ? type.types.filter((p) => !t.isTSNullKeyword(p) && !t.isTSUndefinedKeyword(p)) : type ? [type] : [];
    return all.length > 0 && all.every((p) => t.isTSTypeReference(p) && t.isIdentifier(p.typeName) && OF_THE_BROWSER.test(p.typeName.name) && !this.own.has(p.typeName.name));
  }
}

const OF_THE_BROWSER = /^(File|Blob|Date|RegExp|Promise|URL|FormData|DataTransfer|ImageData|ImageBitmap|MediaStream|AbortController|AbortSignal|(Intersection|Resize|Mutation)Observer|DOMRect|Node|Element|Document|Window|(HTML|SVG)\w*Element|\w*Event)$/;
