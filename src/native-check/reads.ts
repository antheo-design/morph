import ts from 'typescript';
import { bare, declarationOf, eachNode, memberName } from './bindings.js';
import type { NativeProgram } from './program.js';

/**
 * Which values get as far as a use of a name. A component often looks at what it was given before it uses it:
 * `TONES[tone] ?? tone`, `tone in TONES ? … : tone`, `if (tone === 'none') return null`. What reaches the use is then not
 * all the name can hold, and following every value would call right code wrong.
 */

type Access = ts.PropertyAccessExpression | ts.ElementAccessExpression;
const isAccess = (node: ts.Node): node is Access => ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);

/** Whether an expression only reads: a name, or members of one (`item.tone`, `this.props.tone`). */
export function isRead(node: ts.Expression): boolean {
  const at = bare(node);
  return ts.isIdentifier(at) || at.kind === ts.SyntaxKind.ThisKeyword || (isAccess(at) && memberName(at) !== null && isRead(at.expression));
}

/** The name a read starts from: `item` of `item.tone`. */
export function rootOf(node: ts.Expression): ts.Identifier | null {
  const at = bare(node);
  if (ts.isIdentifier(at)) return at;
  return isAccess(at) ? rootOf(at.expression) : null;
}

function sameRead(program: NativeProgram, a: ts.Expression, b: ts.Expression): boolean {
  const [one, other] = [bare(a), bare(b)];
  if (ts.isIdentifier(one) && ts.isIdentifier(other)) {
    const declaration = one.text === other.text ? declarationOf(program, one) : null;
    return declaration !== null && declaration === declarationOf(program, other);
  }
  if (isAccess(one) && isAccess(other)) return memberName(one) !== null && memberName(one) === memberName(other) && sameRead(program, one.expression, other.expression);
  return one.kind === ts.SyntaxKind.ThisKeyword && other.kind === ts.SyntaxKind.ThisKeyword;
}

/** Whether `part` is what is read, or something it is read from: `item` for `item.tone`. */
function covers(program: NativeProgram, part: ts.Expression, read: ts.Expression): boolean {
  if (sameRead(program, part, read)) return true;
  const at = bare(read);
  return isAccess(at) && covers(program, part, at.expression);
}

/** The longest read an identifier starts. A method that is called on it is no part of it: `tone` of `tone.startsWith('#')`. */
function wholeRead(id: ts.Identifier): ts.Expression {
  let at: ts.Expression = id;
  for (;;) {
    const { parent } = at;
    if (ts.isNonNullExpression(parent) || ts.isParenthesizedExpression(parent)) at = parent;
    else if (isAccess(parent) && parent.expression === at && memberName(parent) !== null && !(ts.isCallExpression(parent.parent) && parent.parent.expression === parent)) at = parent;
    else return at;
  }
}

const isName = (id: ts.Identifier): boolean => {
  const { parent } = id;
  return (ts.isPropertyAccessExpression(parent) && parent.name === id) || (ts.isPropertyAssignment(parent) && parent.name === id) || ts.isJsxAttribute(parent) || (ts.isBindingElement(parent) && parent.propertyName === id);
};

/** Every place under a node that reads what `read` reads, or what it is read from. */
function placesOf(program: NativeProgram, within: ts.Node, read: ts.Expression): ts.Expression[] {
  const out: ts.Expression[] = [];
  eachNode(within, (node) => {
    if (!ts.isIdentifier(node) || isName(node)) return;
    const whole = wholeRead(node);
    if (covers(program, whole, read)) out.push(whole);
  });
  return out;
}
const mentions = (program: NativeProgram, within: ts.Node, read: ts.Expression): boolean => placesOf(program, within, read).length > 0;

const NOTHING = /^(?:null|undefined|'undefined'|"undefined")$/;
const EQUALS = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);
const JOINS = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);

/** Whether a test looks at which value it is. Asking only whether there is one (`tone`, `!tone`, `tone != null`) does not. */
function looksAt(program: NativeProgram, test: ts.Expression, read: ts.Expression): boolean {
  const at = bare(test);
  if (ts.isPrefixUnaryExpression(at) && at.operator === ts.SyntaxKind.ExclamationToken) return looksAt(program, at.operand, read);
  if (ts.isBinaryExpression(at) && JOINS.has(at.operatorToken.kind)) return looksAt(program, at.left, read) || looksAt(program, at.right, read);
  if (isRead(at)) return false;
  if (ts.isBinaryExpression(at) && EQUALS.has(at.operatorToken.kind)) {
    const sides = [bare(at.left), bare(at.right)];
    if (sides.some((s) => NOTHING.test(s.getText()) || ts.isTypeOfExpression(s))) return false;
  }
  return mentions(program, at, read);
}

const LEAVES = [ts.isReturnStatement, ts.isThrowStatement, ts.isContinueStatement, ts.isBreakStatement];

/** Whether a statement ends the run of the code after it. */
export const leaves = (statement: ts.Statement): boolean => LEAVES.some((is) => is(statement)) || (ts.isBlock(statement) && statement.statements.some(leaves));

/** Whether the code on the way to a use has sorted the values already, so that only some of them get there. */
function sorted(program: NativeProgram, read: ts.Expression): boolean {
  for (let at: ts.Node = read; at.parent; at = at.parent) {
    const { parent } = at;
    if (ts.isConditionalExpression(parent) && at !== parent.condition && (looksAt(program, parent.condition, read) || mentions(program, at === parent.whenTrue ? parent.whenFalse : parent.whenTrue, read))) return true;
    if (ts.isBinaryExpression(parent) && at === parent.right && JOINS.has(parent.operatorToken.kind)) {
      // `TONES[tone] ?? tone` gets here only for a tone the table does not have
      if (parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ? looksAt(program, parent.left, read) : mentions(program, parent.left, read)) return true;
    }
    if (ts.isIfStatement(parent) && at !== parent.expression) {
      const other = at === parent.thenStatement ? parent.elseStatement : parent.thenStatement;
      if (looksAt(program, parent.expression, read) || (other && mentions(program, other, read))) return true;
    }
    if (ts.isCaseClause(parent) || ts.isDefaultClause(parent)) {
      if (mentions(program, parent.parent.parent.expression, read)) return true;
    }
    if (ts.isBlock(parent) || ts.isCaseOrDefaultClause(parent)) {
      for (const earlier of parent.statements) {
        if (earlier === at) break;
        if (ts.isIfStatement(earlier) && leaves(earlier.thenStatement) && (looksAt(program, earlier.expression, read) || mentions(program, earlier.thenStatement, read))) return true;
        if (ts.isSwitchStatement(earlier) && mentions(program, earlier.expression, read)) return true;
      }
    }
  }
  return false;
}

const ASKS = new Set(['has', 'get', 'includes', 'indexOf', 'hasOwn', 'hasOwnProperty']);

/** What the code around a name does with it, besides handing it on: `lookup` a table by it, `compare` it with a value. */
function usedTo(program: NativeProgram, does: 'lookup' | 'compare', read: ts.Expression): boolean {
  const root = rootOf(read);
  const declaration = root && declarationOf(program, root);
  const scope = declaration ? ts.findAncestor(declaration, ts.isFunctionLike) : ts.findAncestor(read, ts.isClassLike);
  if (!scope) return false;
  return placesOf(program, scope, read).some((place) => {
    const { parent } = place;
    if (does === 'lookup') {
      if (ts.isElementAccessExpression(parent)) return parent.argumentExpression === place;
      if (ts.isBinaryExpression(parent)) return parent.operatorToken.kind === ts.SyntaxKind.InKeyword && parent.left === place;
      return ts.isCallExpression(parent) && parent.expression !== place && ASKS.has(memberName(bare(parent.expression)) ?? '');
    }
    if (ts.isSwitchStatement(parent)) return true;
    if (ts.isBinaryExpression(parent)) return EQUALS.has(parent.operatorToken.kind) && ![parent.left, parent.right].some((s) => NOTHING.test(s.getText()));
    // tone.startsWith('--')
    return isAccess(parent) && ts.isCallExpression(parent.parent) && parent.parent.expression === parent;
  });
}

/**
 * Whether a value a name can hold gets to this read of it. A `first` value (a default, a first state) is there unless the
 * code sorts it out on the way. A `given` one also has to be handed on untouched: one of several callers gave it, and a
 * component that compares it may treat it in a way its other props decide.
 */
export function reaches(program: NativeProgram, read: ts.Expression, by: 'first' | 'given'): boolean {
  return !sorted(program, read) && !usedTo(program, 'lookup', read) && (by === 'first' || !usedTo(program, 'compare', read));
}
