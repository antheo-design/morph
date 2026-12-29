import * as t from '@babel/types';
import { ASKS, CHANGES, FUNCTIONS, LIBRARIES } from '../../../form/known-calls.js';
import { asLatest, asMarkup, asWrite } from '../../../form/names.js';
import { childrenOf, isTypeOnly, namesOf, unwrap } from '../../../form/scope.js';

const IMPURE_MEMBERS = new Set(['random', 'defineProperty', 'defineProperties', 'setPrototypeOf', 'freeze', 'seal']);
const MAKES = new Set(['Set', 'Map', 'Date', 'Array', 'RegExp', 'URL', 'URLSearchParams', 'Error']);
/** What an event or a ref holds is another thing a moment later. */
const MOVES = new Set(['current', 'target', 'currentTarget', 'relatedTarget', 'nativeEvent', 'dataTransfer', 'clipboardData']);

/**
 * Whether code gives the same answer whenever it runs and leaves nothing changed, so React may run it later, or twice, as it
 * does with an updater. `moving`: names that may hold something else by then.
 */
export function isPure(node: t.Node, moving: (name: string, node: t.Node) => boolean): boolean {
  const own = new Set<string>();
  const pure = (n: t.Node | null | undefined): boolean => {
    if (!n || isTypeOnly(n) || t.isTSType(n)) return true;
    const e = unwrap(n);
    if (asLatest(e) !== null) return true;
    if (asWrite(e) || asMarkup(e)) return false;
    switch (e.type) {
      case 'Identifier':
        return own.has(e.name) || !moving(e.name, e);
      case 'MemberExpression':
      case 'OptionalMemberExpression':
        return !(!e.computed && t.isIdentifier(e.property) && MOVES.has(e.property.name)) && pure(e.object) && (!e.computed || pure(e.property));
      case 'CallExpression':
      case 'OptionalCallExpression':
        return call(e);
      case 'NewExpression': {
        const made = t.isIdentifier(e.callee) && MAKES.has(e.callee.name);
        return made && !(e.callee as t.Identifier).name.startsWith('Date') ? e.arguments.every(pure) : made && e.arguments.length > 0 && e.arguments.every(pure);
      }
      case 'ArrowFunctionExpression':
      case 'FunctionExpression':
        if (e.async || e.generator) return false;
        e.params.flatMap((p) => namesOf(p)).forEach((x) => own.add(x));
        return pure(e.body);
      case 'VariableDeclaration':
        e.declarations.flatMap((d) => namesOf(d.id)).forEach((x) => own.add(x));
        return e.declarations.every((d) => pure(d.init));
      case 'AssignmentExpression':
        return ownRoot(e.left) && (!t.isMemberExpression(e.left) || !e.left.computed || pure(e.left.property)) && pure(e.right);
      case 'UpdateExpression':
        return ownRoot(e.argument);
      case 'UnaryExpression':
        return e.operator === 'delete' ? ownRoot(e.argument) : pure(e.argument);
      case 'AwaitExpression':
      case 'YieldExpression':
      case 'ClassExpression':
      case 'ImportExpression':
      case 'TaggedTemplateExpression':
      case 'ThrowStatement':
        return false;
      case 'ObjectProperty':
        return (!e.computed || pure(e.key)) && pure(e.value);
      default:
        return childrenOf(e).every(pure);
    }
  };
  /** Something the code made itself, so changing it changes nothing outside. */
  const ownRoot = (n: t.Node): boolean => {
    let root = unwrap(n);
    while (t.isMemberExpression(root) || t.isOptionalMemberExpression(root)) root = unwrap(root.object);
    return (t.isIdentifier(root) && own.has(root.name)) || t.isPattern(root);
  };
  const call = (e: t.CallExpression | t.OptionalCallExpression): boolean => {
    if (!e.arguments.every(pure)) return false;
    const callee = unwrap(e.callee);
    if (t.isIdentifier(callee)) return FUNCTIONS.has(callee.name) || callee.name.startsWith('$');
    if (t.isArrowFunctionExpression(callee) || t.isFunctionExpression(callee)) return pure(callee);
    if ((!t.isMemberExpression(callee) && !t.isOptionalMemberExpression(callee)) || callee.computed || !t.isIdentifier(callee.property)) return false;
    const { name } = callee.property;
    if (t.isIdentifier(callee.object) && LIBRARIES.has(callee.object.name)) return !IMPURE_MEMBERS.has(name) && (name !== 'assign' || !t.isIdentifier(e.arguments[0]) || ownRoot(e.arguments[0]));
    if (CHANGES.has(name)) return ownRoot(callee.object) || (t.isNewExpression(unwrap(callee.object)) && pure(callee.object));
    return ASKS.has(name) && pure(callee.object);
  };
  return pure(node);
}
