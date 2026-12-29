import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../analyzer/parse.js';
import { namesIn } from './tree.js';

/**
 * `onAnimationEnd={(e) => e.currentTarget.removeAttribute('data-beat')}`: Reanimated tells that a CSS animation or
 * transition is over, and not of which view. The element that is asked is the one the handler stands on, so the handler
 * asks a ref of that: `root.current!.removeAttribute('data-beat')`. An element without one gets it where the component
 * can hold it, which it cannot for each item of a list.
 */

const ENDS = /^on(?:Animation|Transition)(?:Start|End|Run|Iteration|Cancel)$/;

const isMember = (n: t.Node, name: string): n is t.MemberExpression => t.isMemberExpression(n) && !n.computed && t.isIdentifier(n.property, { name });

/** The places in a handler that ask its event for the element, but for those that only compare it. */
function asked(fn: t.ArrowFunctionExpression | t.FunctionExpression): t.MemberExpression[] {
  const [event] = fn.params;
  if (!t.isIdentifier(event)) return [];
  const isAsked = (n: t.Node, name: string): boolean => isMember(n, name) && t.isIdentifier(n.object, { name: event.name });
  const compared = new Set<t.Node>();
  const all: t.MemberExpression[] = [];
  t.traverseFast(fn.body, (n) => {
    if (t.isBinaryExpression(n) && ((isAsked(n.left, 'target') && isAsked(n.right, 'currentTarget')) || (isAsked(n.left, 'currentTarget') && isAsked(n.right, 'target')))) compared.add(n.left).add(n.right);
    if (isAsked(n, 'currentTarget') && !compared.has(n)) all.push(n as t.MemberExpression);
  });
  return all;
}

const isRef = (init: t.Node | null | undefined): boolean => t.isCallExpression(init) && (t.isIdentifier(init.callee, { name: 'useRef' }) || isMember(init.callee, 'useRef'));

/** The component an element stands right in, with a body to put a hook in. */
function componentOf(path: NodePath): t.BlockStatement | null {
  const fn = path.getFunctionParent();
  if (!fn || !t.isBlockStatement(fn.node.body)) return null;
  const name = fn.isFunctionDeclaration() ? fn.node.id?.name : fn.parentPath?.isVariableDeclarator() && t.isIdentifier(fn.parentPath.node.id) ? fn.parentPath.node.id.name : null;
  return name && /^[A-Z]/.test(name) ? fn.node.body : null;
}

export function placeEndRefs(ast: t.File, code: string): void {
  if (!/\bon(?:Animation|Transition)\w+=/.test(code) || !code.includes('currentTarget')) return;
  const imports = ast.program.body.find((s): s is t.ImportDeclaration => t.isImportDeclaration(s) && s.source.value === 'react' && s.importKind !== 'type' && !s.specifiers.some((one) => t.isImportNamespaceSpecifier(one)));
  let changed = false;
  traverse(ast, {
    Program: { exit: (path) => void (changed && path.scope.crawl()) },
    JSXOpeningElement(path: NodePath<t.JSXOpeningElement>) {
      const { node } = path;
      if (!t.isJSXIdentifier(node.name) || !/^[a-z]/.test(node.name.name)) return;
      const found = node.attributes.flatMap((a) => {
        const value = t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) && ENDS.test(a.name.name) && t.isJSXExpressionContainer(a.value) ? a.value.expression : null;
        return t.isArrowFunctionExpression(value) || t.isFunctionExpression(value) ? asked(value) : [];
      });
      if (!found.length || node.attributes.some((a) => t.isJSXSpreadAttribute(a))) return;
      const written = node.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'ref' }));
      let name: string;
      if (written) {
        const ref = t.isJSXExpressionContainer(written.value) ? written.value.expression : null;
        const binding = t.isIdentifier(ref) ? path.scope.getBinding(ref.name) : undefined;
        if (!t.isIdentifier(ref) || !binding?.constant || !t.isVariableDeclarator(binding.path.node) || !isRef(binding.path.node.init)) return;
        name = ref.name;
      } else {
        const body = componentOf(path);
        const type = TYPES[node.name.name] ?? 'HTMLElement';
        if (!body) return;
        const taken = namesIn(ast);
        name = 'endedRef';
        for (let i = 2; taken.has(name); i++) name = `endedRef${i}`;
        let use = 'useRef';
        const known = imports?.specifiers.find((one): one is t.ImportSpecifier => t.isImportSpecifier(one) && t.isIdentifier(one.imported, { name: 'useRef' }));
        if (known) use = known.local.name;
        else {
          if (taken.has('useRef')) return;
          const specifier = t.importSpecifier(t.identifier('useRef'), t.identifier('useRef'));
          if (imports) imports.specifiers.push(specifier);
          else ast.program.body.unshift(t.importDeclaration([specifier], t.stringLiteral('react')));
        }
        const made = t.callExpression(t.identifier(use), [t.nullLiteral()]);
        made.typeParameters = t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier(type))]);
        body.body.unshift(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), made)]));
        node.attributes.push(t.jsxAttribute(t.jsxIdentifier('ref'), t.jsxExpressionContainer(t.identifier(name))));
      }
      changed = true;
      // the type of what is asked is that of the place it stands in, which stays
      for (const one of found) {
        const { loc, start, end } = one;
        const current = t.memberExpression(t.identifier(name), t.identifier('current'));
        for (const key of Object.keys(one)) delete (one as unknown as Record<string, unknown>)[key];
        Object.assign(one, t.tsNonNullExpression(Object.assign(current, { loc, start, end })), { loc, start, end });
      }
    },
  });
}

const TYPES: Readonly<Record<string, string>> = { div: 'HTMLDivElement', span: 'HTMLSpanElement', button: 'HTMLButtonElement', img: 'HTMLImageElement', p: 'HTMLParagraphElement', input: 'HTMLInputElement', svg: 'SVGSVGElement', li: 'HTMLLIElement', ul: 'HTMLUListElement' };
