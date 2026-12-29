import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../analyzer/parse.js';
import { browserName } from './browser/names.js';
import { outOfTypes } from './elements/nodes.js';
import { endOfChain, putIn } from './elements/settle.js';
import { removeStatement } from './elements/statements.js';

/**
 * Other names for the page and what belongs to it: `const root = document.documentElement`, `const { innerWidth } = window`.
 * The passes know a thing of the browser by what it is called there, so such a name is written out where it is used.
 */
const PAGE = /^(?:window|navigator|document(?:\.(?:body|documentElement|head)(?:\.(?:style|classList|dataset))?)?)$/;

export function writePageNames(ast: t.File, code: string): void {
  if (!/\b(?:window|document|navigator|globalThis)\b/.test(code)) return;
  // one name may stand behind another: `const { documentElement } = document; const { style } = documentElement;`
  for (let found = true; found; ) {
    found = false;
    traverse(ast, {
      VariableDeclarator(path) {
        const { id, init } = path.node;
        if (!init || !isOfPage(path, init)) return;
        if (t.isObjectPattern(id)) found = takeApart(path, id, init) || found;
        else if (t.isIdentifier(id)) found = writeOut(path, id.name, init) || found;
      },
    });
  }
}

/** `document.body`, and nothing that has to be asked for first: `opener?.document` is another page. */
const isOfPage = (path: NodePath, init: t.Expression): boolean => PAGE.test(browserName(path, init) ?? '');

/** `const { body, documentElement: root } = document` as one declaration for each. */
function takeApart(path: NodePath<t.VariableDeclarator>, id: t.ObjectPattern, init: t.Expression): boolean {
  const { parentPath: declaration } = path;
  if (!declaration.isVariableDeclaration() || !(declaration.parentPath.isBlockStatement() || declaration.parentPath.isProgram() || declaration.parentPath.isStaticBlock())) return false;
  const own: t.VariableDeclarator[] = [];
  for (const property of id.properties) {
    if (!t.isObjectProperty(property) || property.computed || !t.isIdentifier(property.key) || !t.isIdentifier(property.value)) return false;
    const { key, value } = property;
    const member = t.memberExpression(t.cloneNode(init), t.identifier(key.name));
    // what is known of the type here is known by the place of the name
    member.loc = member.property.loc = key.loc ?? null;
    own.push(Object.assign(t.variableDeclarator(value, member), { loc: property.loc }));
  }
  if (!own.length) return false;
  path.replaceWithMultiple(own);
  declaration.scope.crawl();
  return true;
}

/** Whether a value is said to be of a type with more in it than the browser has. */
function hasMore(value: t.Expression): boolean {
  if (!t.isTSAsExpression(value) && !t.isTSTypeAssertion(value)) return false;
  return !t.isTSAnyKeyword(value.typeAnnotation) && !t.isTSUnknownKeyword(value.typeAnnotation);
}

function writeOut(path: NodePath<t.VariableDeclarator>, name: string, init: t.Expression): boolean {
  const binding = path.scope.getBinding(name);
  if (!binding?.constant || binding.path !== path || path.parentPath.parentPath?.isExportNamedDeclaration()) return false;
  for (const use of binding.referencePaths) if (!use.isIdentifier() || use.parentPath?.isExportSpecifier() || use.parentPath?.isTSTypeQuery()) return false;
  // `const eager = window as Window & { requestSoon?: … }`: what is asked of it is known by its name (`if (eager.requestSoon) eager.requestSoon()`)
  if (hasMore(init) && /^(?:window|navigator)$/.test(browserName(path, init) ?? '')) return false;
  // a name of the author's own that hides the browser's where the page is used
  const [first] = (browserName(path, init) ?? '').split('.');
  if (binding.referencePaths.some((use) => use.scope.hasBinding(first ?? '', true))) return false;
  for (const use of binding.referencePaths) {
    const { loc, start, end } = use.node;
    const written = Object.assign(t.cloneNode(init), { loc, start, end });
    if (use.parentPath?.isObjectProperty({ shorthand: true })) use.parentPath.node.shorthand = false;
    use.replaceWith(written);
  }
  path.remove();
  path.scope.crawl();
  return true;
}

/** What stands in the head of a page: the colour of the browser's bar, its icon, its title. */
const HEAD = /^\s*(?:head\s*>?\s*)?(?:meta|link|title|base)\b[^,]*$/;

/**
 * `document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colour)`: an app has no head, so there is
 * nothing to find, and what was to be done with it goes. Gives the places that asked.
 */
export function leaveOutHead(ast: t.File, code: string): t.Node[] {
  if (!/querySelector\w*[^(]*\(\s*['"`]\s*(?:head|meta|link|title|base)\b/.test(code)) return [];
  const asked: t.Node[] = [];
  traverse(ast, {
    'CallExpression|OptionalCallExpression'(path: NodePath) {
      const { node } = path;
      if (!t.isCallExpression(node) && !t.isOptionalCallExpression(node)) return;
      const [selector] = node.arguments;
      if (!t.isStringLiteral(selector) || !HEAD.test(selector.value) || !/^document(?:\.head)?\.querySelector$/.test(browserName(path, node.callee) ?? '')) return;
      asked.push(node);
      leaveOut(path);
    },
  });
  return asked;
}

/** Takes out what is asked of a value that is null. */
function leaveOut(path: NodePath): void {
  const { path: at, parent } = outOfTypes(path);
  if (parent?.isVariableDeclarator() && t.isIdentifier(parent.node.id)) {
    const binding = parent.scope.getBinding(parent.node.id.name);
    if (binding?.constant && binding.path === parent) {
      // the last first: what a branch loses with one use may hold the next
      for (const use of [...binding.referencePaths].reverse()) if (stillThere(use)) leaveOut(use);
      parent.scope.crawl();
      if (!parent.scope.getBinding(parent.node.id.name)?.referenced) parent.remove();
      return;
    }
  }
  if (!parent || (at.key !== 'object' && at.key !== 'callee')) return putIn(path, t.nullLiteral());
  const whole = outOfTypes(endOfChain(path));
  const does = whole.parent?.isAssignmentExpression() && whole.path.key === 'left' ? whole.parent : whole.path;
  if (does.parentPath?.isExpressionStatement()) removeStatement(does.parentPath);
  else putIn(does, t.identifier('undefined'));
}

const stillThere = (path: NodePath): boolean => !path.removed && !path.find((up) => up.removed || (up.parentPath !== null && up.container === null));
