import * as t from '@babel/types';

/** `a.b.c` as text, null for anything that is not a plain way to a property. */
function wayOf(node: t.Node): string | null {
  if (t.isIdentifier(node)) return node.name;
  if ((!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) || node.computed || !t.isIdentifier(node.property)) return null;
  const from = wayOf(node.object);
  return from && `${from}.${node.property.name}`;
}

const isNothing = (node: t.Node): boolean => t.isNullLiteral(node) || t.isIdentifier(node, { name: 'undefined' });

/** The properties that are there when `test` comes out as `holds`. */
function* shownBy(test: t.Node, holds: boolean): Generator<string> {
  if (t.isUnaryExpression(test, { operator: '!' })) return yield* shownBy(test.argument, !holds);
  if (t.isLogicalExpression(test, { operator: holds ? '&&' : '||' })) {
    yield* shownBy(test.left, holds);
    return yield* shownBy(test.right, holds);
  }
  if (t.isBinaryExpression(test) && isNothing(test.right) && /^[!=]==?$/.test(test.operator)) {
    const way = test.operator.startsWith('!') === holds ? wayOf(test.left) : null;
    if (way) yield way;
    return;
  }
  const way = holds ? wayOf(test) : null;
  if (way) yield way;
}

/** Whether what comes after a statement only runs when it was not taken: `if (!row.link) return null`. */
function leaves(node: t.Statement): boolean {
  if (t.isBlockStatement(node)) return node.body.some(leaves);
  return t.isReturnStatement(node) || t.isThrowStatement(node) || t.isContinueStatement(node) || t.isBreakStatement(node);
}

const NONE: ReadonlySet<string> = new Set();
const more = (known: ReadonlySet<string>, ways: Iterable<string>): ReadonlySet<string> => {
  // a plain name that is never written again stays known inside a function
  const added = [...ways].filter((way) => way.includes('.'));
  return added.length ? new Set([...known, ...added]) : known;
};

/**
 * Writes `!` behind a property that a condition has shown to be there, where a function of the conversion stands between the
 * two: after `if (!row.link) return null` or `row.link && …`, TypeScript knows `row.link`, and forgets it inside of a function
 * that is written around the element. In the functions of the source nothing is written: there the file had to say it itself.
 */
export function keepNarrowed(program: t.Program): void {
  visit(program, NONE, NONE);
}

/** `known` is what TypeScript knows to be there at this place, and `forgotten` what it knew outside of the function around it. */
function visit(node: t.Node, known: ReadonlySet<string>, forgotten: ReadonlySet<string>): void {
  if (t.isFunction(node)) {
    // (only what was parsed has a place in the source)
    forgotten = typeof node.start === 'number' ? NONE : new Set([...forgotten, ...known]);
    known = NONE;
  }
  for (const key of t.VISITOR_KEYS[node.type] ?? []) {
    const slot = node as unknown as Record<string, t.Node | (t.Node | null)[] | null | undefined>;
    const held = slot[key];
    let here = more(known, shownIn(node, key));
    const next = (child: t.Node): t.Node => {
      visit(child, here, forgotten);
      const way = forgotten.size && t.isMemberExpression(child) && isAskedOf(node, key) ? wayOf(child) : null;
      if (t.isIfStatement(child) && leaves(child.consequent)) here = more(here, shownBy(child.test, false));
      return way && forgotten.has(way) && !here.has(way) ? t.tsNonNullExpression(child as t.Expression) : child;
    };
    if (Array.isArray(held)) held.forEach((child, i) => void (child && (held[i] = next(child))));
    else if (held) slot[key] = next(held);
  }
}

/** What the test of a node has shown to be there in one of its parts. */
function shownIn(node: t.Node, key: string): Iterable<string> {
  if (t.isLogicalExpression(node) && key === 'right' && node.operator !== '??') return shownBy(node.left, node.operator === '&&');
  if ((t.isConditionalExpression(node) || t.isIfStatement(node)) && key !== 'test') return shownBy(node.test, key === 'consequent');
  return NONE;
}

/** Whether the value in this place has to be there: something is read from it, it is called, handed on, or counted with. */
const isAskedOf = (node: t.Node, key: string): boolean =>
  (t.isMemberExpression(node) && (key === 'object' || node.computed)) ||
  (t.isCallExpression(node) && (key === 'callee' || key === 'arguments')) ||
  (t.isBinaryExpression(node) && !/^[!=]=/.test(node.operator)) ||
  t.isJSXExpressionContainer(node) || t.isJSXSpreadAttribute(node) || t.isSpreadElement(node);
