import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { Project } from '../analyzer/deps.js';
import { parseSource, traverse } from '../analyzer/parse.js';
import type { GraphNode } from '../pipeline.js';
import { changed, inOneLine, type Change } from './changes.js';

/**
 * Hooks called in the middle of something else, as statements of their own: a component of another framework calls them
 * once, and what is made of their results is worked out again when these change.
 *
 *     const name = useUser().name          const user = useUser(); const name = user.name
 *     return useCounter(first)             const counter = useCounter(first); return counter
 *     const [[from, to], set] = useState…  const [fromValue, set] = useState…; const [from, to] = fromValue
 *     const { size = 10 } = usePage()      const { size: sizeValue } = usePage(); const size = sizeValue === undefined ? 10 : sizeValue
 */
export function stepsOut(nodes: readonly GraphNode[], project: Project): { nodes: GraphNode[]; project: Project } | null {
  const rewritten = new Map(project.rewritten);
  let any = false;
  const out = nodes.map((node) => {
    const next = node.css || node.data || !/\buse[A-Z]\w*\s*[(<]/.test(node.code) ? node.code : inSteps(node.code, node.file);
    if (next === node.code) return node;
    any = true;
    rewritten.set(node.file, next);
    return { ...node, code: next };
  });
  return any ? { nodes: out, project: { ...project, rewritten } } : null;
}

/** Hooks that a value is made of in place, wherever they are called. */
const IN_PLACE = new Set(['useContext', 'useMemo', 'useCallback', 'useId']);
/** Hooks that give a list of two, which is known by the names of its members. */
const PAIRS = new Set(['useState', 'useReducer']);

/** The name of the hook an expression calls. */
function hookOf(node: t.Node | null | undefined): string | null {
  if (!t.isCallExpression(node)) return null;
  const { callee } = node;
  const name = t.isIdentifier(callee) ? callee.name : t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.property) ? callee.property.name : '';
  return /^use[A-Z]/.test(name) ? name : null;
}

const isPattern = (node: t.Node | null | undefined): node is t.ObjectPattern | t.ArrayPattern => t.isObjectPattern(node) || t.isArrayPattern(node);
/** What stands around a value and leaves it as it is: `useUser()!`, `(useUser() as User)`. */
const isAround = (node: t.Node | null | undefined): boolean => t.isTSNonNullExpression(node) || t.isTSAsExpression(node) || t.isTSSatisfiesExpression(node) || t.isParenthesizedExpression(node);

function inSteps(source: string, file: string): string {
  let code = source;
  // a hook in what another one is given gets its turn after that one
  for (let changes = lifted(code, file); changes.length; changes = lifted(code, file)) code = changed(code, changes);
  return changed(code, apart(code, file));
}

/** Names nothing of a file has yet. */
function namer(code: string): (base: string) => string {
  const taken = new Set(code.match(/[\w$]+/g));
  return (base) => {
    let name = base;
    for (let n = 1; taken.has(name) || !t.isValidIdentifier(name); n++) name = `${base}Value${n > 1 ? n : ''}`;
    taken.add(name);
    return name;
  };
}

/** The changes that give one hook of each statement a statement of its own. */
function lifted(code: string, file: string): Change[] {
  const changes: Change[] = [];
  const nameFor = namer(code);
  const textOf = (node: t.Node): string => code.slice(node.start ?? 0, node.end ?? 0);
  const done = new Set<t.Node>();
  const lift = (path: NodePath<t.CallExpression>): void => {
    const hook = hookOf(path.node);
    const fn = path.getFunctionParent();
    const statement = path.getStatementParent();
    if (!hook || !fn || !statement) return;
    const body = fn.node.body;
    const isWhole = !t.isBlockStatement(body);
    const home = isWhole ? body : statement.node;
    if (done.has(home) || (!isWhole && statement.parent !== body)) return;
    let whole: NodePath = path;
    while (isAround(whole.parent)) whole = whole.parentPath!;
    const { parent } = whole;
    const isReturned = parent === fn.node || t.isReturnStatement(parent);
    const isStatement = t.isVariableDeclarator(parent) || t.isExpressionStatement(parent);
    const isPair = PAIRS.has(hook);
    if (hook === 'useEffectEvent') {
      // a function made once here reads what is current by itself, which is all that React's hook is for
      const [callback] = path.node.arguments;
      if (!callback || !t.isExpression(callback) || (t.isFunction(callback) && t.isVariableDeclarator(parent))) return;
      done.add(home);
      changes.push({ start: path.node.start ?? 0, end: path.node.end ?? 0, text: textOf(callback) });
      return;
    }
    if (IN_PLACE.has(hook)) return;
    if (hook === 'useSyncExternalStore' && isReturned) return;
    if (isStatement && !(isPair && t.isVariableDeclarator(parent) && t.isIdentifier(parent.id))) return;
    const base = hook.charAt(3).toLowerCase() + hook.slice(4);
    // `useState(…)[0]` is one of the pair, all else the whole of it
    const at = isPair && t.isMemberExpression(parent) && parent.computed && t.isNumericLiteral(parent.property) ? parent.property.value : null;
    let made: string;
    let use: string;
    let used: t.Node = whole.node;
    if (isPair) {
      const names = [nameFor(base), nameFor(`set${base.charAt(0).toUpperCase()}${base.slice(1)}`)];
      made = at === null ? `[${names.join(', ')}]` : `[${', '.repeat(at)}${names[at]}]`;
      use = at === null ? `[${names.join(', ')}] as const` : names[at]!;
      if (at !== null) used = parent;
    } else {
      made = nameFor(base);
      use = made;
    }
    const step = `const ${made} = ${textOf(whole.node)};`;
    done.add(home);
    changes.push({ start: used.start ?? 0, end: used.end ?? 0, text: use });
    if (isWhole) {
      const from = code.lastIndexOf('=>', body.start ?? 0) + 2;
      const end = fn.node.end ?? 0;
      changes.push({ start: from, end: from, text: ` { ${step} return` }, { start: end, end, text: '; }' });
    } else {
      const start = statement.node.start ?? 0;
      changes.push({ start, end: start, text: `${step} ` });
    }
  };
  traverse(parseSource(code, file), { CallExpression: { exit: lift } });
  return changes;
}

/** The changes that take a hook's result apart in a second step, where that is more than giving its members names. */
function apart(code: string, file: string): Change[] {
  const changes: Change[] = [];
  const nameFor = namer(code);
  traverse(parseSource(code, file), {
    VariableDeclarator(path) {
      const { id, init } = path.node;
      const { parent } = path;
      if (!isPattern(id) || !hookOf(init) || !t.isVariableDeclaration(parent)) return;
      const after: string[] = [];
      const firstOf = (pattern: t.LVal): string => nameFor(`${Object.keys(t.getBindingIdentifiers(pattern))[0] ?? 'inner'}Value`);
      const named = (part: t.Node | null, isShort: boolean): void => {
        const inner = t.isAssignmentPattern(part) ? part.left : part;
        if (!part || !(t.isAssignmentPattern(part) || isPattern(part)) || !t.isLVal(inner)) return;
        const name = firstOf(inner);
        changes.push({ start: part.start ?? 0, end: part.end ?? 0, text: isShort ? `${inOneLine(inner)}: ${name}` : name });
        after.push(`${inOneLine(inner)} = ${t.isAssignmentPattern(part) ? `${name} === undefined ? ${inOneLine(part.right)} : ${name}` : name}`);
      };
      if (t.isArrayPattern(id)) id.elements.forEach((part) => named(part, false));
      else if (id.properties.some((part) => t.isRestElement(part))) {
        const name = firstOf(id);
        changes.push({ start: id.start ?? 0, end: id.typeAnnotation?.start ?? id.end ?? 0, text: name });
        after.push(`${inOneLine({ ...id, typeAnnotation: null })} = ${name}`);
      } else for (const part of id.properties) if (t.isObjectProperty(part)) named(part.value, part.shorthand);
      if (!after.length) return;
      const isOne = parent.declarations.length === 1;
      const end = (isOne ? parent.end : path.node.end) ?? 0;
      changes.push({ start: end, end, text: isOne ? `${code[end - 1] === ';' ? '' : ';'} ${after.map((one) => `${parent.kind} ${one};`).join(' ')}` : after.map((one) => `, ${one}`).join('') });
    },
  });
  return changes;
}
