import * as t from '@babel/types';

/** What is known of a value where some code stands: the only texts it can be, and the ones it is not. */
interface Known {
  is: ReadonlySet<string> | null;
  not: ReadonlySet<string>;
}
type Facts = ReadonlyMap<string, Known>;

/**
 * Takes out the questions that the code around them has answered: inside `kind === 'dot' ? … : …` nothing has to ask for
 * `kind === 'ring'`. The style of an element is worked out by itself, so it asks for every kind, and TypeScript refuses a
 * comparison that can never hold. For the same reason what an author writes has none, and stays as it is. A member of an
 * object may be another one after a call, so what is known of it is only used in a style, which is worked out in one go.
 */
export function leaveOutSettled(program: t.Program): void {
  const changed = new Set<string>();
  t.traverseFast(program, (node) => {
    const target = t.isAssignmentExpression(node) || t.isForXStatement(node) ? node.left : t.isUpdateExpression(node) ? node.argument : null;
    if (!target || t.isVariableDeclaration(target)) return;
    const name = nameOf(target);
    for (const one of name ? [name] : Object.keys(t.getBindingIdentifiers(target))) changed.add(one);
  });
  new Settled(changed).visit(program, new Map(), false);
}

class Settled {
  constructor(private readonly changed: ReadonlySet<string>) {}

  /** The node, or what takes its place. */
  visit(node: t.Node, facts: Facts, inStyle: boolean): t.Node {
    if (t.isConditionalExpression(node)) {
      const answer = this.answer(node.test, facts, inStyle);
      if (answer !== undefined) return this.visit(answer ? node.consequent : node.alternate, facts, inStyle);
      node.test = this.visit(node.test, facts, inStyle) as t.Expression;
      node.consequent = this.visit(node.consequent, this.learn(node.test, true, facts), inStyle) as t.Expression;
      node.alternate = this.visit(node.alternate, this.learn(node.test, false, facts), inStyle) as t.Expression;
      return node;
    }
    if (t.isLogicalExpression(node) && node.operator !== '??') {
      const isAnd = node.operator === '&&';
      const answer = this.answer(node.left, facts, inStyle);
      if (answer !== undefined) return answer === isAnd ? this.visit(node.right, facts, inStyle) : t.booleanLiteral(answer);
      node.left = this.visit(node.left, facts, inStyle) as t.Expression;
      node.right = this.visit(node.right, this.learn(node.left, isAnd, facts), inStyle) as t.Expression;
      return node;
    }
    if (t.isIfStatement(node)) {
      node.consequent = this.visit(node.consequent, this.learn(node.test, true, facts), inStyle) as t.Statement;
      if (node.alternate) node.alternate = this.visit(node.alternate, this.learn(node.test, false, facts), inStyle) as t.Statement;
      return node;
    }
    if (t.isBlockStatement(node)) {
      let known = without(facts, node.body.flatMap((s) => (t.isDeclaration(s) ? Object.keys(t.getBindingIdentifiers(s)) : [])));
      node.body = node.body.map((statement) => {
        const next = this.visit(statement, known, inStyle) as t.Statement;
        // after `if (kind === 'dot') return …;` it is something else
        if (t.isIfStatement(next) && !next.alternate && leaves(next.consequent)) known = this.learn(next.test, false, known);
        return next;
      });
      return node;
    }
    // code that runs later finds a member of an object as it is by then; a name that nothing writes to is the same
    const inside = without(t.isFunction(node) ? new Map([...facts].filter(([name]) => !name.includes('.'))) : facts, namesOf(node));
    const styled = inStyle || (t.isJSXAttribute(node) && /style$|^animatedProps$/i.test(String(node.name.name)));
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child: unknown = Reflect.get(node, key);
      const visited = (one: unknown): unknown => (one && typeof one === 'object' && 'type' in one ? this.visit(one as t.Node, inside, styled) : one);
      if (!Array.isArray(child)) {
        if (child) Reflect.set(node, key, visited(child));
        continue;
      }
      const next = child.map(visited);
      // a list of styles has no use for a no that stands there now
      Reflect.set(node, key, styled && t.isArrayExpression(node) ? next.filter((one, i) => one === child[i] || !t.isBooleanLiteral(one as t.Node, { value: false })) : next);
    }
    return node;
  }

  /** What a condition comes to where only impossible comparisons decide it. */
  private answer(test: t.Expression, facts: Facts, inStyle: boolean): boolean | undefined {
    if (!facts.size) return undefined;
    if (t.isParenthesizedExpression(test)) return this.answer(test.expression, facts, inStyle);
    if (t.isUnaryExpression(test, { operator: '!' })) {
      const inner = this.answer(test.argument, facts, inStyle);
      return inner === undefined ? undefined : !inner;
    }
    if (t.isLogicalExpression(test) && test.operator !== '??') {
      const [left, right] = [this.answer(test.left, facts, inStyle), this.answer(test.right, facts, inStyle)];
      const decides = test.operator === '||';
      if (left === decides || (right === decides && isQuiet(test.left))) return decides;
      return left === !decides && right === !decides ? !decides : undefined;
    }
    const asked = comparison(test);
    const known = asked && facts.get(asked.name);
    if (!asked || !known || (!inStyle && asked.name.includes('.'))) return undefined;
    const isImpossible = known.not.has(asked.value) || (known.is !== null && !known.is.has(asked.value));
    return isImpossible ? !asked.yes : undefined;
  }

  /** What is known besides where a condition has come out so. */
  private learn(test: t.Expression, yes: boolean, facts: Facts): Facts {
    if (t.isParenthesizedExpression(test)) return this.learn(test.expression, yes, facts);
    if (t.isUnaryExpression(test, { operator: '!' })) return this.learn(test.argument, !yes, facts);
    if (t.isLogicalExpression(test) && test.operator !== '??') {
      if ((test.operator === '&&') === yes) return this.learn(test.right, yes, this.learn(test.left, yes, facts));
      const one = yes ? eitherOf(test) : null;
      return one ? this.add(facts, one.name, { is: one.values, not: new Set() }) : facts;
    }
    const asked = comparison(test);
    if (!asked) return facts;
    const value = new Set([asked.value]);
    return this.add(facts, asked.name, asked.yes === yes ? { is: value, not: new Set() } : { is: null, not: value });
  }

  private add(facts: Facts, name: string, { is, not }: Known): Facts {
    if ([...this.changed].some((one) => name === one || name.startsWith(`${one}.`))) return facts;
    const known = facts.get(name);
    const both = known?.is && is ? new Set([...is].filter((value) => known.is?.has(value))) : (is ?? known?.is ?? null);
    return new Map([...facts, [name, { is: both, not: new Set([...(known?.not ?? []), ...not]) }]]);
  }
}

/** The names that a function, a loop or a `catch` brings along for what stands in it. */
function namesOf(node: t.Node): string[] {
  const from = t.isFunction(node) ? node.params : t.isForXStatement(node) ? [node.left] : t.isForStatement(node) ? [node.init] : t.isCatchClause(node) ? [node.param] : [];
  return from.flatMap((one) => (one ? Object.keys(t.getBindingIdentifiers(one)) : []));
}

/** Whether nothing happens by asking. */
function isQuiet(node: t.Expression): boolean {
  let quiet = true;
  t.traverseFast(node, (one) => {
    if (/^(?:Optional)?CallExpression$|^(?:New|Assignment|Update|Await|Yield)Expression$|^TaggedTemplate/.test(one.type)) quiet = false;
  });
  return quiet;
}

function without(facts: Facts, names: readonly string[]): Facts {
  if (!facts.size || !names.length) return facts;
  return new Map([...facts].filter(([name]) => !names.includes(name.split('.')[0] ?? '')));
}

/** `kind`, `event.status`: a name, or a path of names. */
function nameOf(node: t.Node): string | null {
  if (t.isIdentifier(node)) return node.name;
  if (t.isTSNonNullExpression(node) || t.isParenthesizedExpression(node)) return nameOf(node.expression);
  if ((!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) || node.computed || !t.isIdentifier(node.property)) return null;
  const object = nameOf(node.object);
  return object && `${object}.${node.property.name}`;
}

/** `kind === 'dot'` and `kind !== 'dot'` */
function comparison(node: t.Expression): { name: string; value: string; yes: boolean } | null {
  if (!t.isBinaryExpression(node) || !/^[!=]==$/.test(node.operator) || !t.isStringLiteral(node.right)) return null;
  const name = nameOf(node.left);
  return name === null ? null : { name, value: node.right.value, yes: node.operator === '===' };
}

/** `kind === 'dot' || kind === 'ring'` */
function eitherOf(node: t.Expression): { name: string; values: Set<string> } | null {
  if (t.isParenthesizedExpression(node)) return eitherOf(node.expression);
  if (t.isLogicalExpression(node, { operator: '||' })) {
    const [left, right] = [eitherOf(node.left), eitherOf(node.right)];
    return left && right && left.name === right.name ? { name: left.name, values: new Set([...left.values, ...right.values]) } : null;
  }
  const asked = comparison(node);
  return asked?.yes ? { name: asked.name, values: new Set([asked.value]) } : null;
}

const leaves = (node: t.Statement): boolean => t.isReturnStatement(node) || t.isThrowStatement(node) || (t.isBlockStatement(node) && node.body.length > 0 && leaves(node.body[node.body.length - 1] as t.Statement));
