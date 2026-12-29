import * as t from '@babel/types';
import { parseSource } from '../analyzer/parse.js';
import { errorMessage } from '../utils/errors.js';
import { declaredBy, isName, runsLater, statementNames, walk, type Above } from './names.js';
import { ruleProblem, type Rule } from './rule.js';

/** How a hole stands in a pattern, which says what is put in its place. */
export type SpotForm = 'expression' | 'declared' | 'tag' | 'list' | 'statements' | 'children' | 'attributes';

export interface Spot {
  hole: string;
  form: SpotForm;
  /** its place in the pattern's text */
  start: number;
  end: number;
  /** `$wrapped($inner)` in the replacement: what each name it uses is there, in the order of `uses` */
  given: readonly { start: number; end: number }[] | null;
  /** the moments and conditions it is worked out under, inside the pattern */
  when: string;
  /** whether it is worked out while the component renders */
  rendering: boolean;
  /** the holes that are declared where it stands, before it */
  scope: ReadonlySet<string>;
  /** the same with those that come after it in the same blocks: their names are taken there too */
  around: ReadonlySet<string>;
  /** the replacement's own names that are declared where it stands */
  inside: ReadonlySet<string>;
}

export interface Pattern {
  text: string;
  /** the statements, or the one expression */
  roots: readonly t.Node[];
  spots: readonly Spot[];
  /** names that are nobody's hole, each with its places: declared by the pattern itself, or from outside */
  own: ReadonlyMap<string, readonly Place[]>;
  outside: ReadonlyMap<string, readonly Place[]>;
}
export interface Place {
  start: number;
  end: number;
  /** `{ name }`: the key has to stay */
  short: boolean;
}

/** What a pattern may name that it does not declare, besides React's exports: what every program finds, and nothing that acts. */
export const FREE: ReadonlySet<string> = new Set('undefined Array Boolean Math NaN Number Object String Infinity Map Set JSON'.split(' '));
export const REACT_NAMES: ReadonlySet<string> = new Set('Fragment Children cloneElement createElement isValidElement memo forwardRef useCallback useContext useDeferredValue useEffect useId useImperativeHandle useInsertionEffect useLayoutEffect useMemo useReducer useRef useState useSyncExternalStore useTransition startTransition'.split(' '));

const isHole = (name: string): boolean => name.startsWith('$');
/** What makes a piece of the pattern run or not, or more than once. */
const DEPENDS: ReadonlyMap<string, readonly string[]> = new Map([
  ['ConditionalExpression', ['consequent', 'alternate']], ['IfStatement', ['consequent', 'alternate']], ['LogicalExpression', ['right']],
  ['ForStatement', ['test', 'update', 'body']], ['ForOfStatement', ['body']], ['ForInStatement', ['body']], ['WhileStatement', ['test', 'body']], ['DoWhileStatement', ['test', 'body']],
  ['SwitchCase', ['test', 'consequent']], ['TryStatement', ['handler', 'finalizer']],
]);

/** Reads one side of a rule. */
export function patternOf(rule: Rule, side: 'from' | 'to'): Pattern {
  const text = rule[side];
  const { name, on, holes } = rule;
  const fail = (what: string): Error => ruleProblem(`The rule ${name}, "${side}": ${what}`);
  const before = on === 'expression' ? '(' : 'function $rule() {';
  let file: t.File;
  try {
    file = parseSource(`${before}${text}\n${on === 'expression' ? ')' : '}'}`, 'rule.tsx');
  } catch (error) {
    throw fail(`it cannot be read as ${on === 'expression' ? 'an expression' : 'statements'}. ${errorMessage(error).replace(/^rule\.tsx: /, '')}`);
  }
  if ((file.comments ?? []).length) throw fail('it has a comment. What there is to say goes into "why".');
  const [first, ...more] = file.program.body;
  if (more.length || !first) throw fail('there is more in it than one piece.');
  const roots = on === 'expression' ? (t.isExpressionStatement(first) ? [first.expression] : []) : t.isFunctionDeclaration(first) ? first.body.body : [];
  if (!roots.length) throw fail('there is nothing in it.');

  const at = (n: t.Node): { start: number; end: number } => ({ start: (n.start ?? 0) - before.length, end: (n.end ?? 0) - before.length });
  const spots: Spot[] = [];
  const own = new Map<string, Place[]>();
  const outside = new Map<string, Place[]>();
  const beside = roots.flatMap(statementNames).map((n) => n.name);

  for (const root of roots) {
    walk(root, (node, above) => {
      if (t.isAwaitExpression(node) || t.isYieldExpression(node) || t.isThisExpression(node) || t.isImport(node) || t.isClass(node) || t.isMetaProperty(node)) throw fail(`it may not hold ${node.type}.`);
      const parent = above[above.length - 1];
      if (!(t.isIdentifier(node) || t.isJSXIdentifier(node))) return;
      if (isHole(node.name) && !isName(node, parent) && !(t.isJSXIdentifier(node) && /^JSX(Opening|Closing)Element$/.test(parent?.node.type ?? ''))) throw fail(`${node.name} stands where a name is written as it is.`);
      if (!isName(node, parent) && !isHole(node.name)) return;
      const scope = new Set([...beside, ...above.flatMap((a) => declaredBy(a.node)).map((n) => n.name)]);
      if (isHole(node.name)) {
        spots.push(spotOf(node, above, scope));
        return;
      }
      const short = t.isObjectProperty(parent?.node) && parent.node.shorthand;
      const place = { ...at(node), short };
      const to = scope.has(node.name) ? own : outside;
      const places = to.get(node.name) ?? [];
      if (!places.some((p) => p.start === place.start)) to.set(node.name, [...places, place]);
    });
  }

  function spotOf(node: t.Identifier | t.JSXIdentifier, above: readonly Above[], names: ReadonlySet<string>): Spot {
    const hole = node.name;
    const about = holes[hole];
    if (!about) throw fail(`${hole} is not among the holes.`);
    const parent = above[above.length - 1];
    const higher = above[above.length - 2];
    let whole: t.Node = node;
    let form: SpotForm;
    let given: Spot['given'] = null;
    const declared = above.length > 0 && (t.isVariableDeclarator(parent?.node) ? parent.key === 'id' : declaredBy(parent!.node).includes(node as t.Identifier) || (t.isPattern(parent?.node) || t.isRestElement(parent?.node)));
    switch (about.is) {
      case 'statements':
        if (!t.isExpressionStatement(parent?.node)) throw fail(`${hole} is a run of statements, so it stands as one: ${hole};`);
        [whole, form] = [parent.node, 'statements'];
        break;
      case 'attributes':
        if (!t.isJSXSpreadAttribute(parent?.node)) throw fail(`${hole} is a run of attributes, so it stands as {...${hole}} on an element.`);
        [whole, form] = [parent.node, 'attributes'];
        break;
      case 'values':
      case 'nodes':
        if (t.isSpreadElement(parent?.node) && (t.isArrayExpression(higher?.node) || t.isCallExpression(higher?.node))) [whole, form] = [parent.node, 'list'];
        else if (about.is === 'nodes' && t.isJSXExpressionContainer(parent?.node) && (t.isJSXElement(higher?.node) || t.isJSXFragment(higher?.node))) [whole, form] = [parent.node, 'children'];
        else throw fail(`${hole} is a run, so it stands as ...${hole} in a list${about.is === 'nodes' ? ` or as {${hole}} in an element` : ''}.`);
        break;
      case 'name':
        form = declared ? 'declared' : t.isJSXIdentifier(node) ? 'tag' : 'expression';
        break;
      default:
        if (declared || t.isJSXIdentifier(node)) throw fail(`${hole} is declared here, so it is a name.`);
        form = 'expression';
        if (t.isCallExpression(parent?.node) && parent.key === 'callee' && about.uses?.length) {
          if (side === 'from') throw fail(`${hole}(…) says what its names are in the replacement; here it stands alone.`);
          if (about.uses.some((u) => holes[u]?.is !== 'name')) throw fail(`${hole}(…) can only be given what is read by one name.`);
          if (parent.node.arguments.length !== about.uses.length || !parent.node.arguments.every((a) => t.isExpression(a))) throw fail(`${hole} uses ${about.uses.join(', ')}, so it is given ${about.uses.length}.`);
          whole = parent.node;
          given = parent.node.arguments.map((a) => at(a));
        }
    }
    const functions = above.flatMap((a, i) => (t.isFunction(a.node) ? [runsLater(above[i - 1])] : []));
    const when = above.flatMap((a, i) => [...(t.isFunction(a.node) ? [runsLater(above[i - 1]) ?? ''] : []), ...(DEPENDS.get(a.node.type)?.includes(a.key) ? [`${a.node.type}.${a.key}`] : [])]).filter(Boolean).join(' ');
    // statements a hole stands for may declare names for what comes after them
    const lists = [...above.flatMap((a) => (t.isBlockStatement(a.node) ? [{ body: a.node.body as readonly t.Node[], index: a.index }] : [])), ...(on === 'statements' ? [{ body: roots, index: (roots as readonly t.Node[]).indexOf(above[0]?.node ?? node) }] : [])];
    const holesIn = (list: readonly t.Node[]): string[] => list.flatMap((s) => (t.isExpressionStatement(s) && t.isIdentifier(s.expression) && isHole(s.expression.name) && s.expression.name !== hole ? [s.expression.name] : []));
    const declaredHere = [...names].filter(isHole);
    return { hole, form, ...at(whole), given, when, rendering: functions.every((f) => f === null), scope: new Set([...declaredHere, ...lists.flatMap((l) => holesIn(l.body.slice(0, l.index)))]), around: new Set([...declaredHere, ...lists.flatMap((l) => holesIn(l.body))]), inside: new Set([...names].filter((n) => !isHole(n))) };
  }

  for (const name of outside.keys()) if (!FREE.has(name) && !REACT_NAMES.has(name)) throw fail(`it names ${name}, which it does not declare. Only React's own exports and ${[...FREE].filter((n) => /^[A-Z]/.test(n)).join(', ')} are the same in every file; anything else is a hole.`);
  if (side === 'from' && own.size) throw fail(`${[...own.keys()].join(', ')}: a name it declares is a hole, since every file has names of its own.`);
  return { text, roots, spots: unique(spots), own, outside };
}

/** `{ $x }` is walked as a key and as a value. */
function unique(spots: readonly Spot[]): Spot[] {
  return spots.filter((s, i) => spots.findIndex((o) => o.start === s.start && o.hole === s.hole) === i).sort((a, b) => a.start - b.start);
}

export interface Sides {
  rule: Rule;
  from: Pattern;
  to: Pattern;
}

/** Both sides of a rule, once it is sure that they belong together. */
export function sidesOf(rule: Rule): Sides {
  const [from, to] = [patternOf(rule, 'from'), patternOf(rule, 'to')];
  const fail = (what: string): Error => ruleProblem(`The rule ${rule.name}: ${what}`);
  const [there, here] = [new Set(from.spots.map((s) => s.hole)), new Set(to.spots.map((s) => s.hole))];
  for (const [hole, about] of Object.entries(rule.holes)) {
    if (!there.has(hole)) throw fail(`${hole} is not in "from", so nothing says what it is.`);
    if (about.lists && !here.has(hole)) {
      // a dependency list that names everything its function reads may go, and with it the function
    } else if (!here.has(hole) && about.is !== 'name') throw fail(`${hole} is not in "to", so what stands there would be lost.`);
    if (about.holds && !to.roots.flatMap(statementNames).some((n) => n.name === hole)) throw fail(`the code after it may read ${hole}, which "to" does not declare.`);
    if (about.is === 'name' && rule.on === 'statements' && !about.holds && from.roots.flatMap(statementNames).some((n) => n.name === hole) && here.has(hole)) throw fail(`${hole} is declared beside the code that follows: say what it "holds", or give it no name in "to".`);
  }
  for (const side of [from, to]) {
    for (const { hole, scope, given } of side.spots) {
      const about = rule.holes[hole]!;
      if (given) continue;
      const lost = about.uses?.find((u) => !scope.has(u));
      if (lost && !(side === to && about.is === 'name')) throw fail(`${hole} may use ${lost}, which is not declared where it stands in "${side === from ? 'from' : 'to'}".`);
    }
  }
  // statements that move out of a block would put their names beside code that never saw them
  const beside = (p: Pattern): Set<string> => new Set(p.roots.flatMap((r) => (t.isExpressionStatement(r) && t.isIdentifier(r.expression) && isHole(r.expression.name) ? [r.expression.name] : [])));
  for (const hole of beside(to)) if (!beside(from).has(hole)) throw fail(`${hole} stands in a block in "from" and beside the component's own code in "to", where its names would meet others.`);
  const hooks = (p: Pattern): string => [...p.outside].filter(([n]) => /^use[A-Z]/.test(n)).map(([n, places]) => `${n}×${places.length}`).sort().join();
  if (rule.on === 'expression' && hooks(from) !== hooks(to)) throw fail('an expression may stand under a condition, so its hooks have to stay the same.');
  return { rule, from, to };
}
