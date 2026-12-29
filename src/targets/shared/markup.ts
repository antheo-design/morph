import * as t from '@babel/types';
import { forgetAttributeText, generate } from '../../analyzer/parse.js';

export const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/** SVG containers: whitespace between their children never renders, so they can be printed one child per line. */
const SVG_CONTAINERS = new Set(['svg', 'g', 'defs', 'linearGradient', 'radialGradient', 'mask', 'clipPath', 'pattern', 'filter', 'symbol', 'marker']);

export const SVG_TAGS = new Set([
  ...SVG_CONTAINERS, 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'stop', 'use', 'text', 'tspan', 'image', 'foreignObject',
  'feGaussianBlur', 'feOffset', 'feBlend', 'feColorMatrix', 'feComposite', 'feFlood', 'feMerge', 'feMergeNode', 'feTurbulence', 'feDisplacementMap',
  'feMorphology', 'feComponentTransfer', 'feFuncA', 'feFuncR', 'feFuncG', 'feFuncB', 'feDropShadow', 'feSpecularLighting', 'fePointLight',
  'feDiffuseLighting', 'feDistantLight', 'feSpotLight', 'feImage', 'feTile', 'feConvolveMatrix', 'animate', 'animateTransform', 'animateMotion', 'set', 'title', 'desc',
]);

/** A stylesheet's rules as a component's own `<style>`: Svelte wraps them in `:global { }` so nothing is scoped. */
export function componentStyle(target: 'vue' | 'svelte', sheets: { file: string; code: string }[]): string {
  if (!sheets.length) return '';
  const body = sheets.map((s) => s.code.trim()).join('\n\n');
  if (target === 'vue') return `<style>\n${body}\n</style>\n`;
  const indented = body
    .split('\n')
    .map((line) => (line ? `    ${line}` : line))
    .join('\n');
  return `<style>\n  :global {\n${indented}\n  }\n</style>\n`;
}

const SPACE_NAMES: Record<string, string> = { '\u00a0': '&nbsp;', '\u2002': '&ensp;', '\u2003': '&emsp;', '\u2009': '&thinsp;' };

/** Spaces that are text (a no-break or a wide one) by their names: in a file they cannot be told from a space, and may go as one. */
export function nameSpaces(s: string): string {
  return s.replace(/[\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]/g, (c) => SPACE_NAMES[c] ?? `&#${c.charCodeAt(0)};`);
}

export function escapeText(s: string, svelte: boolean): string {
  let out = nameSpaces(s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
  if (svelte) out = out.replace(/\{/g, '&#123;').replace(/\}/g, '&#125;');
  else out = out.replace(/\{\{/g, '&#123;&#123;').replace(/\}\}/g, '&#125;&#125;');
  return out;
}

/** Escapes a double-quoted attribute value; `&` only where it could start an entity, so `a && b` stays readable. */
export function escapeAttr(s: string): string {
  return s.replace(/&(?=[a-zA-Z#])/g, '&amp;').replace(/"/g, '&quot;');
}

/** One expression as compact single-quoted source, for templates. */
export function printExpr(node: t.Node): string {
  return generate(node, { jsescOption: { quotes: 'single', minimal: true }, compact: false, retainLines: false, comments: false }).code;
}

/** A component's type parameters as the `generic` / `generics` attribute takes them: `T extends string, K`; `mapped` gives a type as the target has it. */
export function genericsAttr(params: t.TSTypeParameterDeclaration | null, mapped: (params: t.TSTypeParameterDeclaration) => t.TSTypeParameterDeclaration): string {
  if (!params?.params.length) return '';
  // each parameter on its own: Babel's printer cannot print the `<…>` list without a parent node
  return mapped(t.cloneNode(params, true)).params.map((p) => printInline(p)).join(', ').replace(/"/g, "'");
}

/** An expression, pattern or type on one line (`{ label, size = 16 }`), for markup that reads as a call. */
export function printInline(node: t.Node): string {
  return generate(node, { jsescOption: { quotes: 'single', minimal: true }, concise: true, comments: false }).code;
}

/**
 * Statements as one program, so a comment Babel attached to two neighbours prints once; top-level trailing comments
 * are dropped because the next statement carries the same comment as its leading one.
 */
export function printProgram(stmts: t.Statement[], options: { decoratorsBeforeExport?: boolean } = {}): string {
  for (const s of stmts) {
    s.trailingComments = null;
    forgetAttributeText(s);
  }
  return generate(t.program(stmts), { jsescOption: { minimal: true, quotes: 'single' }, ...options }).code;
}

/** The security warning for `dangerouslySetInnerHTML`, naming the element, its line and the target's construct. */
export function innerHtmlWarning(tag: string, value: t.Expression, construct: string): string {
  const line = value.loc?.start.line;
  return `<${tag}>${line ? ` at line ${line}` : ''} renders an HTML string unescaped (dangerouslySetInnerHTML, written as ${construct}): untrusted input there is an XSS injection point, so sanitize it first.`;
}
