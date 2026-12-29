import * as t from '@babel/types';
import { propLocal } from '../names.js';
import { copy, freeNames, freshName } from '../rename.js';
import { declaringScope, inScope, NO_SCOPE, unwrap } from '../scope.js';
import type { FormComponent, FormProp, FormStep, FormUnit } from '../types.js';
import { walkCode, walkComponent, walkStep, type CodeVisitor } from '../walk.js';
import type { CodeReport } from './report.js';
import { isFunc } from './tree.js';
import { capitalize } from './attributes.js';

/** Types every file has without importing them. */
const EVERYWHERE = /^(?:Array|ReadonlyArray|Record|Partial|Required|Readonly|Pick|Omit|NonNullable|Exclude|Extract|Map|Set|WeakMap|WeakSet|Date|RegExp|Promise|Function|File|Blob|Event|\w+Event|HTML\w*Element|SVG\w*Element|Element|Node|Intl)$/;

/** Constructors that only make an object of what they are given. */
const MAKERS: ReadonlySet<string> = new Set(['Map', 'Set', 'WeakMap', 'WeakSet', 'Date', 'RegExp']);

const GIVEN = new WeakSet<t.Node>();

/** A prop as the parent gives it, for code that asks whether there is a value at all and not what the default makes of it. */
export function asGiven(prop: string): t.Identifier {
  const node = t.identifier(prop);
  GIVEN.add(node);
  return node;
}

/**
 * The defaults of the props, as the frameworks with live values have them: worked out once for each component, and at the
 * place of the script where they are written. A `fallback` of the form is worked out on every draw and before any step, so only a plain
 * value can stay there as it is. A list or object would be another one on every draw, and whatever follows the prop would
 * never come to rest; a constant of the script would not be there yet.
 */
export class Defaults {
  /** the defaults that stand beside the components, one object for all of them */
  private readonly beside: t.VariableDeclaration[] = [];
  private readonly names = new Set<string>();

  constructor(
    private readonly unit: FormUnit,
    private readonly typescript: boolean,
  ) {}

  /**
   * Puts each default of a finished component where it can stand. `taken`: every name the component's code can see.
   * `live`: a default is worked out again when something it read has changed, as Svelte does it with runes.
   */
  settle(c: FormComponent, taken: ReadonlySet<string>, live = false): void {
    const asked = new Set<string>();
    walkComponent(c, { name: (n) => void (GIVEN.has(n) && asked.add(n.name)) });
    const placed = new Set<FormStep>();
    for (const p of c.props) {
      if (!p.fallback) continue;
      this.withConstants(p, c);
      const own = [...freeNames(p.fallback)].filter((name) => c.names.has(name));
      const { makes, does } = whatItIs(p.fallback);
      const follows = live && readsAtOnce(p.fallback, (name) => own.includes(name) && c.names.get(name) !== 'id');
      // an id is the same on every draw, so a default that only names it needs no keeping
      const once = does || own.some((name) => c.names.get(name) !== 'id') || (makes && own.length > 0);
      if (makes && !once) p.fallback = t.identifier(this.constant(p, c, taken));
      if (once || own.length || asked.has(propLocal(p.name))) inside(p, c, { taken, once, follows, placed });
    }
  }

  /** `const SIZE = 'md'` in the script: the value itself is as good as the name. */
  private withConstants(p: FormProp, c: FormComponent): void {
    p.fallback = walkCode(p.fallback!, {
      name(n, place) {
        if (place.role !== 'read' || inScope(place.scope, n.name)) return;
        const step = c.steps.find((s) => s.kind === 'derived' && s.name === n.name);
        const value = step?.kind === 'derived' ? unwrap(step.value) : null;
        if (!value || !t.isLiteral(value) || t.isTemplateLiteral(value) || t.isRegExpLiteral(value)) return;
        if (t.isObjectProperty(place.parent)) place.parent.shorthand = false;
        place.replace(copy(value));
      },
    });
  }

  private constant(p: FormProp, c: FormComponent, taken: ReadonlySet<string>): string {
    const name = freshName(`default${capitalize(propLocal(p.name))}`, { has: (x) => taken.has(x) || c.names.has(x) || this.names.has(x) });
    this.names.add(name);
    const target = t.identifier(name);
    const type = this.typescript ? this.typeFor(p) : null;
    if (type) target.typeAnnotation = t.tsTypeAnnotation(type);
    this.beside.push(t.variableDeclaration('const', [t.variableDeclarator(target, p.fallback)]));
    return name;
  }

  /** The type of the prop, where all it names can be seen beside the component. */
  private typeFor(p: FormProp): t.TSType | null {
    const empty = t.isArrayExpression(unwrap(p.fallback!)) && !(unwrap(p.fallback!) as t.ArrayExpression).elements.length;
    const none = empty ? t.tsArrayType(t.tsNeverKeyword()) : null;
    if (!p.type) return none;
    const known = new Set(this.unit.imports.map((i) => i.local));
    for (const s of this.unit.types) {
      const inner = t.isExportNamedDeclaration(s) ? s.declaration : s;
      if (t.isTSInterfaceDeclaration(inner) || t.isTSTypeAliasDeclaration(inner)) known.add(inner.id.name);
    }
    let seen = true;
    t.traverseFast(p.type, (n) => {
      if (t.isTSTypeQuery(n) || t.isTSImportType(n)) seen = false;
      if (!t.isTSTypeReference(n)) return;
      let head = n.typeName;
      while (t.isTSQualifiedName(head)) head = head.left;
      if (!t.isIdentifier(head) || !(known.has(head.name) || EVERYWHERE.test(head.name))) seen = false;
    });
    return seen ? copy(p.type) : none;
  }

  /** Puts them after the rest of the file's own code, which they may use. */
  close(): void {
    this.unit.module.push(...this.beside);
  }
}

/**
 * A list or object written in the markup and given to a component. The framework makes it once, or again when what it reads
 * changes; in the form it is another one on every draw, which a component that follows it by identity takes for news.
 * `onlyStill`: the framework makes it anew on every draw as well when it reads anything of the component (Vue does).
 */
export function reportMadeAgain(c: FormComponent, report: CodeReport, framework: string, onlyStill: boolean): void {
  walkComponent(c, {
    node: (n, scope) => {
      if (n.kind !== 'component') return;
      for (const p of n.props) {
        const value = p.value === true || /^(?:\.\.\.|style|className)$/.test(p.name) ? null : unwrap(p.value);
        if (!t.isArrayExpression(value) && !t.isObjectExpression(value)) continue;
        if (onlyStill && [...freeNames(value)].some((name) => inScope(scope, name))) continue;
        report.trust(report.code('made-again'), `${n.name} is taken to look at what is in ${p.name} and not at whether it is another object. ${framework} does not make this one again on every draw, and the form does; keep it in a constant of the script where that counts.`, p.at);
      }
    },
  });
}

/** Whether a value is a new object each time it is worked out, and whether working it out can do or give something else. */
function whatItIs(value: t.Expression): { makes: boolean; does: boolean } {
  let [makes, does] = [false, false];
  walkCode(value, {
    enter(n) {
      if (isFunc(n) || t.isClassExpression(n)) return ((makes = true), false);
      if (t.isArrayExpression(n) || t.isObjectExpression(n) || t.isRegExpLiteral(n)) makes = true;
      else if (t.isNewExpression(n) && t.isIdentifier(n.callee) && MAKERS.has(n.callee.name) && (n.arguments.length || n.callee.name !== 'Date')) makes = true;
      else if (t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n) || t.isTaggedTemplateExpression(n) || t.isAssignmentExpression(n) || t.isUpdateExpression(n) || t.isAwaitExpression(n)) does = true;
      return undefined;
    },
  });
  return { makes, does };
}

/** Whether code reads one of these names while it runs, and not only in a function it makes. */
function readsAtOnce(code: t.Expression, isIt: (name: string) => boolean): boolean {
  let found = false;
  walkCode(code, {
    enter: (n) => (isFunc(n) || t.isClassExpression(n) ? false : undefined),
    name: (n, place) => void (found ||= place.role === 'read' && !inScope(place.scope, n.name) && isIt(n.name)),
  });
  return found;
}

/**
 * A default that has to be worked out inside the component: it calls something, or it uses a name of the script. The prop is
 * left as it is given, and everything that reads it reads the value beside it instead.
 */
function inside(p: FormProp, c: FormComponent, { taken, once, follows, placed }: { taken: ReadonlySet<string>; once: boolean; follows: boolean; placed: Set<FormStep> }): void {
  const prop = propLocal(p.name);
  const claim = (base: string, kind: 'derived'): string => {
    const name = freshName(base, { has: (x) => taken.has(x) || c.names.has(x) });
    c.names.set(name, kind);
    return name;
  };
  const value = p.fallback!;
  const reads = freeNames(value);
  const steps: FormStep[] = [];
  let fallback = value;
  if (once) {
    const name = claim(`default${capitalize(prop)}`, 'derived');
    steps.push({ kind: 'derived', name, value, memo: true, type: null, ...(follows ? {} : { deps: 'mount' }), at: p.at });
    fallback = t.identifier(name);
  }
  const shown = claim(`${prop}Shown`, 'derived');
  renameOwn((v) => walkComponent(c, v), prop, shown);
  p.fallback = null;
  p.optional = true;
  steps.push({ kind: 'derived', name: shown, value: t.conditionalExpression(t.binaryExpression('===', t.identifier(prop), t.identifier('undefined')), fallback, t.identifier(prop)), memo: false, type: null, at: p.at });
  // after what the default needs; what was put before that and follows the prop moves behind it
  let last = c.steps.reduce((at, s, i) => (declares(s).some((name) => reads.has(name)) ? i : at), -1);
  while (placed.has(c.steps[last + 1]!)) last++;
  steps.forEach((s) => placed.add(s));
  const before = c.steps.slice(0, last + 1);
  const waits = (s: FormStep): boolean => s.kind !== 'function' && !declares(s).some((name) => reads.has(name)) && names(s, shown);
  c.steps = [...before.filter((s) => !waits(s)), ...steps, ...before.filter(waits), ...c.steps.slice(last + 1)];
}

function declares(step: FormStep): string[] {
  if (step.kind === 'taken' || step.kind === 'hook') return step.names;
  if (step.kind === 'reducer') return [step.name, step.dispatch];
  return 'name' in step && typeof step.name === 'string' ? [step.name] : [];
}

function names(step: FormStep, name: string): boolean {
  let found = false;
  walkStep(step, { name: (n, place) => void (found ||= n.name === name && !inScope(place.scope, name)) });
  return found;
}

/** Gives a name of the component another one wherever it is read, and not where code further in has that name for itself. */
function renameOwn(walk: (visitor: CodeVisitor) => void, from: string, to: string): void {
  const changes: (() => void)[] = [];
  walk({
    name: (n, place) => {
      if (n.name !== from || GIVEN.has(n) || declaringScope(place.scope, from)?.parent !== NO_SCOPE) return;
      const { parent } = place;
      changes.push(() => {
        n.name = to;
        if (t.isObjectProperty(parent)) parent.shorthand = false;
      });
    },
  });
  changes.forEach((change) => change());
}
