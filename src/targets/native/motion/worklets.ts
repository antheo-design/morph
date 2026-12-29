import type { NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { viewOf } from '../elements/file.js';
import type { NativeContext } from '../plan.js';
import { isMotionValue, motionName } from './values.js';

/** What the UI thread has of JavaScript's own names. */
const GLOBALS: ReadonlySet<string> = new Set(['Math', 'Number', 'String', 'Boolean', 'Array', 'Object', 'JSON', 'parseFloat', 'parseInt', 'isNaN', 'isFinite', 'NaN', 'Infinity', 'undefined', 'console']);

/** Functions of Motion's helpers that are worklets themselves. */
const WORKLETS: ReadonlySet<string> = new Set(['easeIn', 'easeOut', 'easeInOut', 'circIn', 'circOut', 'circInOut', 'backIn', 'backOut', 'backInOut', 'anticipate']);

/** Methods of texts and numbers that ask for the language of the phone, which only JavaScript knows. */
const LOCAL = /^(?:toLocale\w*|localeCompare|normalize)$/;

/** Methods of a motion value that work on both threads. */
const BOTH: ReadonlySet<string> = new Set(['get', 'set', 'jump', 'getVelocity']);

type Fn = t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration;

const bare = (node: t.Node | null | undefined): t.Node | null => (node && (t.isTSAsExpression(node) || t.isTSNonNullExpression(node) || t.isTSSatisfiesExpression(node)) ? bare(node.expression) : (node ?? null));

/**
 * Finds the functions that can work a motion value out on the UI thread. One can when it uses only its parameters, plain
 * values, motion values, JavaScript's own arithmetic and functions of this file of which the same is true. Every other
 * function (a formatter of numbers, a ref, an import) stays on the JavaScript thread, where the helpers run it.
 */
class Finder {
  /** functions to mark; one is taken as safe while it is looked at, so that it can call itself */
  readonly safe = new Set<t.Node>();
  private readonly unsafe = new Set<t.Node>();
  /** functions that read a motion value of the component. Reanimated looks for what to listen to in the function it is given, not in the ones that calls. */
  private readonly readers = new Set<t.Node>();

  /** Whether a function is safe. On success it and the functions it calls are in `safe`. */
  check(path: NodePath): boolean {
    const { node } = path;
    if (!isFn(node) || node.async || node.generator || this.unsafe.has(node)) return false;
    if (this.safe.has(node)) return true;
    const before = new Set(this.safe);
    this.safe.add(node);
    if (this.isPlain(path as NodePath<Fn>)) return true;
    this.unsafe.add(node);
    // what was only safe because of it is looked at again when somebody asks
    this.safe.clear();
    for (const one of before) this.safe.add(one);
    return false;
  }

  private isPlain(path: NodePath<Fn>): boolean {
    let fits = true;
    const fail = (at: NodePath): void => {
      fits = false;
      at.stop();
    };
    path.traverse({
      ThisExpression: fail,
      AwaitExpression: fail,
      JSXElement: fail,
      JSXFragment: fail,
      NewExpression: fail,
      Import: fail,
      TSType: (at) => at.skip(),
      MemberExpression: (at) => {
        const { property, computed } = at.node;
        if (!computed && t.isIdentifier(property) && LOCAL.test(property.name)) fail(at);
      },
      CallExpression: (at) => {
        const callee = bare(at.node.callee);
        // only what a motion value does on both threads: `x.on(…)` and `x.stop()` are JavaScript's
        if (t.isMemberExpression(callee) && isMotionValue(callee.object, at.scope) && !(t.isIdentifier(callee.property) && BOTH.has(callee.property.name))) fail(at);
      },
      ReferencedIdentifier: (at) => {
        const { node } = at;
        if (t.isIdentifier(node) && !this.isKnown(node.name, at.scope, path)) fail(at);
      },
    });
    return fits;
  }

  /** Whether a name can be read on the UI thread. */
  private isKnown(name: string, scope: Scope, fn: NodePath<Fn>): boolean {
    const binding = scope.getBinding(name);
    if (!binding) return GLOBALS.has(name);
    // its own parameters and variables
    if (binding.path === fn || binding.path.findParent((p) => p === fn)) return true;
    if (isMotionValue(t.identifier(name), scope)) {
      this.readers.add(fn.node);
      return true;
    }
    if (binding.kind === 'module') return WORKLETS.has(motionName(name, scope) ?? '');
    if (!binding.constant) return false;
    const { node } = binding.path;
    if (t.isFunctionDeclaration(node)) return this.check(binding.path) && !this.readers.has(node);
    if (!t.isVariableDeclarator(node) || !t.isIdentifier(node.id)) return isPlainType(name, binding.path);
    const init = binding.path.get('init') as NodePath;
    if (isFn(init.node)) return this.check(init) && !this.readers.has(init.node);
    return this.isData(init.node, binding.path.scope, 0);
  }

  /** Whether an expression is made of numbers, texts, and lists and objects of them. */
  private isData(expression: t.Node | null | undefined, scope: Scope, depth: number): boolean {
    const node = bare(expression);
    if (!node || depth > 6) return false;
    const plain = (one: t.Node | null | undefined): boolean => this.isData(one, scope, depth + 1);
    if (t.isLiteral(node) && !t.isTemplateLiteral(node)) return !t.isRegExpLiteral(node);
    if (t.isTemplateLiteral(node)) return true;
    if (t.isBinaryExpression(node)) return true;
    if (t.isUnaryExpression(node)) return true;
    if (t.isConditionalExpression(node)) return plain(node.consequent) && plain(node.alternate);
    if (t.isLogicalExpression(node)) return plain(node.left) && plain(node.right);
    if (t.isArrayExpression(node)) return node.elements.every(plain);
    if (t.isObjectExpression(node)) return node.properties.every((p) => t.isObjectProperty(p) && !p.computed && plain(p.value));
    if (t.isCallExpression(node)) return t.isMemberExpression(node.callee) ? t.isIdentifier(node.callee.object, { name: 'Math' }) : t.isIdentifier(node.callee) && /^(?:Number|String|parseFloat|parseInt|Boolean)$/.test(node.callee.name) && !scope.getBinding(node.callee.name);
    // `items.length` is a number whatever `items` is
    if (t.isMemberExpression(node) && t.isIdentifier(node.property, { name: 'length' })) return true;
    if (!t.isIdentifier(node)) return false;
    const binding = scope.getBinding(node.name);
    if (!binding) return GLOBALS.has(node.name);
    if (!binding.constant) return false;
    const at = binding.path.node;
    return t.isVariableDeclarator(at) && t.isIdentifier(at.id) ? this.isData(at.init, binding.path.scope, depth + 1) : isPlainType(node.name, binding.path);
  }
}

const isFn = (node: t.Node | null | undefined): node is Fn => t.isArrowFunctionExpression(node) || t.isFunctionExpression(node) || t.isFunctionDeclaration(node);

/** Whether a prop or a parameter is a number, a text or a list of them by its default value or its written type. */
function isPlainType(name: string, path: NodePath): boolean {
  const { node } = path;
  const pattern = t.isAssignmentPattern(node) ? node.left : node;
  const isScalar = (type: t.Node | null | undefined): boolean => {
    if (t.isTSNumberKeyword(type) || t.isTSStringKeyword(type) || t.isTSBooleanKeyword(type) || t.isTSLiteralType(type) || t.isTSUndefinedKeyword(type)) return true;
    if (t.isTSUnionType(type)) return type.types.every(isScalar);
    return t.isTSArrayType(type) ? isScalar(type.elementType) : t.isTSParenthesizedType(type) && isScalar(type.typeAnnotation);
  };
  if (t.isIdentifier(pattern)) return t.isTSTypeAnnotation(pattern.typeAnnotation) && isScalar(pattern.typeAnnotation.typeAnnotation);
  if (!t.isObjectPattern(pattern)) return false;
  for (const p of pattern.properties) {
    if (!t.isObjectProperty(p)) continue;
    const value = p.value;
    if (t.isAssignmentPattern(value) && t.isIdentifier(value.left, { name })) return t.isNumericLiteral(value.right) || t.isStringLiteral(value.right) || t.isBooleanLiteral(value.right);
    if (!t.isIdentifier(value, { name }) || !t.isIdentifier(p.key)) continue;
    const key = p.key.name;
    const type = t.isTSTypeAnnotation(pattern.typeAnnotation) ? pattern.typeAnnotation.typeAnnotation : null;
    const members = membersOf(type, path.scope);
    const member = members.find((m) => t.isTSPropertySignature(m) && t.isIdentifier(m.key, { name: key }));
    return t.isTSPropertySignature(member) && isScalar(member.typeAnnotation?.typeAnnotation);
  }
  return false;
}

function membersOf(type: t.Node | null, scope: Scope): readonly t.TSTypeElement[] {
  if (t.isTSTypeLiteral(type)) return type.members;
  if (t.isTSIntersectionType(type)) return type.types.flatMap((one) => membersOf(one, scope));
  if (!t.isTSTypeReference(type) || !t.isIdentifier(type.typeName)) return [];
  const { name } = type.typeName;
  const { block } = scope.getProgramParent();
  if (!t.isProgram(block)) return [];
  for (const statement of block.body) {
    const declared = t.isExportNamedDeclaration(statement) ? statement.declaration : statement;
    if (t.isTSInterfaceDeclaration(declared) && declared.id.name === name) return declared.body.body;
    if (t.isTSTypeAliasDeclaration(declared) && declared.id.name === name) return membersOf(declared.typeAnnotation, scope);
  }
  return [];
}

/** Marks the functions Motion's helpers call on the UI thread. */
export function markWorklets(ctx: NativeContext): void {
  const { program } = viewOf(ctx);
  const finder = new Finder();
  const look = (path: NodePath | undefined): void => {
    if (!path) return;
    if (path.isIdentifier()) {
      const binding = path.scope.getBinding(path.node.name);
      const at = binding?.path;
      if (at?.isFunctionDeclaration()) finder.check(at);
      else if (at?.isVariableDeclarator() && isFn(at.node.init)) finder.check(at.get('init') as NodePath);
    } else finder.check(path);
  };
  program.traverse({
    CallExpression(path) {
      if (!t.isIdentifier(path.node.callee) || motionName(path.node.callee.name, path.scope) !== 'useTransform') return;
      const given = path.get('arguments');
      look(isFn(given[0]?.node) || given.length === 1 ? given[0] : given[1]);
    },
    ObjectProperty(path) {
      // an easing or a target of the author's own, in a transition
      if (t.isIdentifier(path.node.key) && /^(?:ease|modifyTarget)$/.test(path.node.key.name) && isMotionFile(program)) look(path.get('value') as NodePath);
    },
  });
  for (const node of finder.safe) if (isFn(node)) mark(node);
}

const isMotionFile = (program: NodePath<t.Program>): boolean => program.node.body.some((s) => t.isImportDeclaration(s) && /^(?:framer-motion|motion)(?:\/|$)/.test(s.source.value));

function mark(fn: Fn): void {
  if (!t.isBlockStatement(fn.body)) {
    fn.body = t.blockStatement([t.returnStatement(fn.body)]);
    if (t.isArrowFunctionExpression(fn)) fn.expression = false;
  }
  if (fn.body.directives.some((d) => d.value.value === 'worklet')) return;
  fn.body.directives.unshift(t.directive(t.directiveLiteral('worklet')));
}
