import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../../analyzer/parse.js';
import { passOn } from '../elements/file.js';
import { markupAt } from './markup.js';
import type { Note } from './swiper.js';

/**
 * Embla takes a ref: whatever element has it is the box its slides move in, and the first element in that is the row. A
 * phone moves neither by a ref, so both are told of the carousel in the source: `<EmblaView of={emblaRef}>` stands around
 * the box, and `<EmblaRow>` around the row. A ref that turns out to be another one is given to the element as it is.
 */

/** The names that the refs of `useEmblaCarousel` have in some files. The element that takes one is often in another component. */
export function emblaRefs(codes: readonly string[]): ReadonlySet<string> {
  const names = new Set<string>();
  for (const code of codes) {
    if (!code.includes('embla-carousel-react')) continue;
    for (const [, name = ''] of code.matchAll(/\[\s*([\w$]+)[^\]=]*\]\s*(?::[^=]+)?=\s*useEmblaCarousel\b/g)) names.add(name);
    // `carouselRef: emblaRef` of a context, and `ref: emblaRef` of a hook
    for (const [, as = '', name = ''] of code.matchAll(/([\w$]+)\s*:\s*([\w$]+)\s*[,}\n]/g)) if (names.has(name) && as !== 'ref') names.add(as);
  }
  return names;
}

/** Whether some element of a project takes one of the refs. */
export const takesRef = (codes: readonly string[], names: ReadonlySet<string>): boolean => codes.some((code) => [...code.matchAll(/\bref=\{([^}]*)\}/g)].some(([, given = '']) => given.match(/[\w$]+/g)?.some((word) => names.has(word))));

export function placeEmblas(ast: t.File, names: ReadonlySet<string>, isTaken: boolean): Note[] {
  if (!names.size) return [];
  const notes: Note[] = [];
  const count = { made: 0 };
  const found: NodePath<t.JSXElement>[] = [];
  traverse(ast, {
    JSXElement(path) {
      const ref = refOf(path.node, names);
      const code = ref && t.isJSXExpressionContainer(ref.value) ? ref.value.expression : null;
      const init = t.isIdentifier(code) ? path.scope.getBinding(code.name)?.path.node : null;
      // another ref of that name
      const isOther = t.isVariableDeclarator(init) && t.isCallExpression(init.init) && [init.init.callee, t.isMemberExpression(init.init.callee) ? init.init.callee.property : null].some((one) => t.isIdentifier(one, { name: 'useRef' }));
      if (ref && !isOther) found.push(path);
    },
    CallExpression({ node }) {
      if (!isTaken && t.isIdentifier(node.callee, { name: 'useEmblaCarousel' })) notes.push({ severity: 'warning', message: 'No element of these files takes the ref of this carousel, so nothing moves: give it to the box around the slides as `ref={emblaRef}`.', at: node });
    },
  });
  for (const { node } of found) {
    const { openingElement } = node;
    const attribute = refOf(node, names);
    if (!attribute || !t.isJSXExpressionContainer(attribute.value) || !t.isExpression(attribute.value.expression)) continue;
    const row = node.children.find((child) => t.isJSXElement(child) || (t.isJSXExpressionContainer(child) && !t.isJSXEmptyExpression(child.expression)));
    openingElement.attributes = openingElement.attributes.filter((one) => one !== attribute);
    const write = markupAt(node, count);
    if (row) node.children = node.children.map((child) => (child === row ? write(isElement(child) ? '<EmblaRow>{$row}</EmblaRow>' : '<EmblaRow whole>{$row}</EmblaRow>', { row: [child] }) : child));
    // the element itself moves into what stands around it, in its own place of the tree
    const inner = { ...node, openingElement: { ...node.openingElement } };
    const key = openingElement.attributes.find((one) => t.isJSXAttribute(one) && one.name.name === 'key');
    inner.openingElement.attributes = openingElement.attributes.filter((one) => one !== key);
    const made = write('<EmblaView of={$of} {...$key}>{$box}</EmblaView>', { of: attribute.value.expression, key: key ? [key] : [], box: [inner] });
    Object.assign(node, made);
    t.traverseFast(node, (n) => void (t.isJSXElement(n) && t.isJSXIdentifier(n.openingElement.name) && /^Embla(?:View|Row)$/.test(n.openingElement.name.name) && passOn(n)));
  }
  if (found.length) {
    const specifiers = ['EmblaView', 'EmblaRow'].map((name) => t.importSpecifier(t.identifier(name), t.identifier(name)));
    const known = ast.program.body.find((one): one is t.ImportDeclaration => t.isImportDeclaration(one) && one.source.value === 'embla-carousel-react' && one.importKind !== 'type');
    if (known) known.specifiers.push(...specifiers);
    else ast.program.body.unshift(t.importDeclaration(specifiers, t.stringLiteral('embla-carousel-react')));
  }
  return notes;
}

const isElement = (node: t.Node): boolean => t.isJSXElement(node) && t.isJSXIdentifier(node.openingElement.name) && /^[a-z]/.test(node.openingElement.name.name);

/** `ref={emblaRef}` and `ref={carousel.emblaRef}`. */
function refOf({ openingElement }: t.JSXElement, names: ReadonlySet<string>): t.JSXAttribute | null {
  for (const one of openingElement.attributes) {
    if (!t.isJSXAttribute(one) || one.name.name !== 'ref' || !t.isJSXExpressionContainer(one.value)) continue;
    const { expression } = one.value;
    const name = t.isIdentifier(expression) ? expression.name : t.isMemberExpression(expression) && t.isIdentifier(expression.property) ? expression.property.name : null;
    if (name && names.has(name)) return one;
  }
  return null;
}
