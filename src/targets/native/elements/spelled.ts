import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { bare, type FileView } from './file.js';
import { dataName, elementKinds, memberName } from './nodes.js';

/**
 * Ways to write a thing that hide the element. `'danger' in el.dataset` asks `el.hasAttribute('data-danger')`, and `table.rows`
 * is every `tr` in the table. Of a style: `el.style.width = el.style.height = size`, one write inside another, and
 * `const { style } = el; style.width = size`. Each write becomes a statement of its own on the element, in the order
 * JavaScript does them, so that whoever takes a write finds a whole one.
 */
export function spellOut(view: FileView): void {
  if (/\bin\s[^;]*\.dataset\b/.test(view.ctx.code)) spellOutHas(view);
  if (PARTS.test(view.ctx.code)) spellOutParts(view);
  if (!/\bstyle\b/.test(view.ctx.code)) return;
  view.program.traverse({
    VariableDeclarator(path) {
      const kept = keptStyle(path);
      if (!kept || !elementKinds(view, kept.element, path, 'style')) return;
      const { element } = kept;
      const isLoose = holdsQuestion(element) || (t.isOptionalMemberExpression(path.node.init) && path.node.init.optional);
      const style = (): t.Expression => (isLoose ? t.optionalMemberExpression(t.cloneNode(element), t.identifier('style'), false, t.isOptionalMemberExpression(path.node.init) && path.node.init.optional) : t.memberExpression(t.cloneNode(element), t.identifier('style')));
      // `if (style)` asks whether there is an element
      for (const reference of kept.references) reference.replaceWith(isTested(reference) ? t.cloneNode(element) : style());
      path.remove();
    },
  });
  view.program.traverse({
    ExpressionStatement(path) {
      const targets: t.AssignmentExpression['left'][] = [];
      let value: t.Expression = path.node.expression;
      while (t.isAssignmentExpression(value, { operator: '=' })) {
        targets.unshift(value.left);
        value = bare(value.right);
      }
      if (targets.length < 2 || !targets.some(isStyle) || !isRepeatable(value)) return;
      const { loc } = path.node.expression;
      const statements = targets.map((left, i) => t.expressionStatement({ ...t.assignmentExpression('=', left, i ? t.cloneNode(value) : value), loc }));
      if (statements[0]) t.inheritsComments(statements[0], path.node);
      path.replaceWithMultiple(statements);
    },
  });
}

/** The parts of a table by the names a table has for them, and the question that finds the same ones. */
const PARTS = /\.(?:rows|tHead|tFoot|tBodies|cells)\b/;
const PARTS_OF: Readonly<Record<string, Readonly<Record<string, readonly [method: string, selector: string]>>>> = {
  HTMLTableElement: { rows: ['querySelectorAll', 'tr'], tHead: ['querySelector', 'thead'], tFoot: ['querySelector', 'tfoot'], tBodies: ['querySelectorAll', 'tbody'] },
  HTMLTableSectionElement: { rows: ['querySelectorAll', 'tr'] },
  HTMLTableRowElement: { cells: ['querySelectorAll', 'td, th'] },
};

function spellOutParts(view: FileView): void {
  view.program.traverse({
    'MemberExpression|OptionalMemberExpression'(path: NodePath) {
      const { node } = path;
      if ((!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) || !t.isExpression(node.object)) return;
      const name = memberName(node) ?? '';
      const kinds = PARTS.test(`.${name}`) ? elementKinds(view, node.object, path, name) : null;
      const [part, ...others] = new Set((kinds ?? []).map((kind) => PARTS_OF[kind]?.[name]?.join(' ')));
      if (!part || others.length) return;
      const [method = ''] = part.split(' ', 1);
      const { loc } = node;
      const asked = [t.stringLiteral(part.slice(method.length + 1))];
      // the question stands where the name stood, so that it is found by its place as one the author wrote
      if (t.isOptionalMemberExpression(node)) path.replaceWith({ ...t.optionalCallExpression({ ...t.optionalMemberExpression(node.object, t.identifier(method), false, node.optional), loc }, asked, false), loc });
      else path.replaceWith({ ...t.callExpression({ ...t.memberExpression(node.object, t.identifier(method)), loc }, asked), loc });
    },
  });
}

function spellOutHas(view: FileView): void {
  view.program.traverse({
    BinaryExpression(path) {
      const { operator, left, right } = path.node;
      const data = operator === 'in' && t.isStringLiteral(left) ? bare(right) : null;
      if (!t.isStringLiteral(left) || !t.isMemberExpression(data) || memberName(data) !== 'dataset' || !elementKinds(view, data.object, path, 'dataset')) return;
      const { loc } = path.node;
      path.replaceWith({ ...t.callExpression({ ...t.memberExpression(data.object, t.identifier('hasAttribute')), loc: data.loc }, [t.stringLiteral(dataName(left.value))]), loc });
    },
  });
}

/** `const s = el.style` and `const { style: s } = el`, for an element whose name stays its own, where `s` is only written to or read from. */
function keptStyle(path: NodePath<t.VariableDeclarator>): { element: t.Expression; references: readonly NodePath[] } | null {
  const { id, init } = path.node;
  if (!init) return null;
  const [property] = t.isObjectPattern(id) ? id.properties : [];
  const isTakenOut = t.isObjectPattern(id) && id.properties.length === 1 && t.isObjectProperty(property) && !property.computed && t.isIdentifier(property.key, { name: 'style' });
  const name = isTakenOut ? property.value : id;
  const value = bare(init);
  const isMember = t.isMemberExpression(value) || t.isOptionalMemberExpression(value);
  const from = isTakenOut ? value : isMember && memberName(value) === 'style' ? value.object : null;
  const element = t.isExpression(from) ? bare(from) : null;
  // `box.current` is the same element for as long as one function runs, and so is `held.el` where nobody puts another there
  const { holder, names } = chainOf(element);
  const held = t.isIdentifier(holder) ? path.scope.getBinding(holder.name) : undefined;
  if (!element || (!held?.constant && !t.isThisExpression(holder)) || !t.isIdentifier(name)) return null;
  const fn = path.scope.getFunctionParent()?.path;
  if (names.some((one) => one !== 'current') && (!fn || puts(fn.node, names))) return null;
  const binding = path.scope.getBinding(name.name);
  const isHolder = (use: NodePath): boolean => isTested(use) || !!((use.key === 'object' && (use.parentPath?.isMemberExpression() || use.parentPath?.isOptionalMemberExpression())) || (use.key === 0 && use.parentPath?.isCallExpression() && memberName(use.parentPath.node.callee) === 'assign'));
  // a name of the same spelling further in would be taken for the element
  const reaches = ({ scope }: NodePath): boolean => (!held || scope.getBinding(held.identifier.name) === held) && (!names.length || scope.getFunctionParent() === path.scope.getFunctionParent());
  return binding?.constant && binding.referencePaths.every((use) => isHolder(use) && reaches(use)) ? { element, references: binding.referencePaths } : null;
}

/** `held.current?.el` as `held`, with the names on the way; no holder for anything but names. */
function chainOf(value: t.Expression | null): { holder: t.Expression | null; names: string[] } {
  const names: string[] = [];
  let at = value;
  while (t.isMemberExpression(at) || t.isOptionalMemberExpression(at)) {
    const name = memberName(at);
    if (name === null || !t.isExpression(at.object)) return { holder: null, names };
    names.push(name);
    at = bare(at.object);
  }
  return { holder: at, names };
}

const holdsQuestion = (value: t.Expression): boolean => {
  let holds = false;
  t.traverseFast(value, (n) => void (holds ||= t.isOptionalMemberExpression(n)));
  return holds;
};

/** Whether code puts something else under one of these names. */
function puts(code: t.Node, names: readonly string[]): boolean {
  let does = false;
  t.traverseFast(code, (n) => void (does ||= t.isAssignmentExpression(n) && names.includes(memberName(n.left) ?? '')));
  return does;
}

/** `if (style)`, `style && …`, `!style` */
const isTested = (use: NodePath): boolean => !!(use.key === 'test' || use.parentPath?.isUnaryExpression({ operator: '!' }) || (use.key === 'left' && use.parentPath?.isLogicalExpression({ operator: '&&' })));

/** `el.style.width` */
const isStyle = (target: t.Node): boolean => t.isMemberExpression(target) && memberName(target.object) === 'style';

/** Whether a value can be worked out twice, which nobody notices of a sum or of a text made of numbers. */
function isRepeatable(value: t.Expression): boolean {
  let holds = true;
  t.traverseFast(value, (node) => {
    if (t.isCallExpression(node)) holds &&= isSum(node.callee);
    else if (t.isOptionalCallExpression(node) || t.isAssignmentExpression(node) || t.isUpdateExpression(node) || t.isAwaitExpression(node) || t.isYieldExpression(node) || t.isNewExpression(node) || t.isFunction(node) || t.isTaggedTemplateExpression(node)) holds = false;
  });
  return holds;
}

/** `Math.max`, `String`, `x.toFixed`: they give the same each time and do nothing else. */
const isSum = (callee: t.Node): boolean =>
  t.isIdentifier(callee) ? /^(?:Number|String)$/.test(callee.name) : t.isMemberExpression(callee) && (t.isIdentifier(callee.object, { name: 'Math' }) ? memberName(callee) !== 'random' : /^(?:toFixed|toString)$/.test(memberName(callee) ?? ''));
