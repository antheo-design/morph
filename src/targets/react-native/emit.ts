import * as t from '@babel/types';
import type { NodePath } from '@babel/traverse';
import type { Diagnostic, EmittedFile } from '../../types.js';
import type { ModuleIR } from '../../ir/model.js';
import { classifyImport, resolveLocal, unsupportedReason, type Project } from '../../analyzer/deps.js';
import { parseSource, traverse } from '../../analyzer/parse.js';
import { containsJSX, unwrap } from '../../ir/lower.js';
import { styleKey } from '../../ir/style.js';
import { relative } from 'node:path';
import { importPath, type ModuleLayout } from '../shared/layout.js';
import { toPosix } from '../../utils/fs-safe.js';
import { nextFontObject } from '../shared/module.js';
import { printProgram } from '../shared/markup.js';
import type { GraphNode } from '../../pipeline.js';
import { glslToSksl, looksLikeGlsl } from './skia.js';
import { transformMotion } from './motion.js';
import { isSheet } from '../../analyzer/sheets.js';

export interface RNContext {
  project: Project;
  diagnostics: Diagnostic[];
  layouts: Map<string, ModuleLayout>;
}

/** Web tags as React Native components. */
const VIEW_TAGS = new Set(['div', 'section', 'article', 'header', 'footer', 'main', 'nav', 'aside', 'ul', 'ol', 'li', 'form', 'figure', 'figcaption', 'fieldset', 'dl', 'dt', 'dd', 'details', 'summary', 'dialog', 'menu', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'i', 'b']);
const TEXT_TAGS = new Set(['span', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'label', 'strong', 'em', 'small', 'code', 'pre', 'blockquote', 'q', 'cite', 'abbr', 'time', 'mark', 'sub', 'sup', 'kbd', 'legend', 'caption', 'output']);
/** `<i>` and `<b>` hold icons or text: they become Text when they contain text, else View. */
const SVG_COMPONENTS: Record<string, string> = {
  svg: 'Svg', path: 'Path', circle: 'Circle', rect: 'Rect', g: 'G', line: 'Line', polyline: 'Polyline', polygon: 'Polygon', ellipse: 'Ellipse',
  defs: 'Defs', linearGradient: 'LinearGradient', radialGradient: 'RadialGradient', stop: 'Stop', mask: 'Mask', clipPath: 'ClipPath',
  pattern: 'Pattern', use: 'Use', symbol: 'Symbol', text: 'SvgText', tspan: 'TSpan', image: 'SvgImage', marker: 'Marker', foreignObject: 'ForeignObject',
};
const TEXT_HOSTS = new Set(['View', 'Pressable', 'ScrollView', 'Animated.View', 'AnimatedPressable']);

/** Text styling: on React Native it only applies to <Text>, so it moves from a container to the text inside. */
const TEXT_CLASS = /^(?:[\w-]+:)*(?:text-|font-|leading-|tracking-|decoration-|indent-|whitespace-|break-|italic$|not-italic$|uppercase$|lowercase$|capitalize$|normal-case$|underline$|overline$|line-through$|no-underline$|truncate$|antialiased$|subpixel-antialiased$)/;

const DROP_ATTRS = new Set(['htmlFor', 'tabIndex', 'title', 'type', 'draggable', 'spellCheck', 'autoComplete', 'contentEditable', 'dir', 'lang', 'translate', 'hidden', 'aria-describedby', 'aria-controls', 'aria-owns', 'aria-haspopup', 'aria-pressed', 'aria-current', 'aria-orientation', 'aria-valuetext', 'aria-roledescription', 'xmlns', 'suppressHydrationWarning', 'target', 'rel', 'name', 'form', 'method', 'action', 'noValidate']);
const RN_ARIA = new Set(['aria-label', 'aria-labelledby', 'aria-hidden', 'aria-busy', 'aria-disabled', 'aria-expanded', 'aria-selected', 'aria-checked', 'aria-live', 'aria-modal', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow']);

/** Style properties React Native has no equivalent for. */
const WEB_ONLY_STYLE = new Set(['boxShadow', 'backgroundImage', 'background', 'transition', 'transitionProperty', 'transitionDuration', 'animation', 'animationName', 'filter', 'backdropFilter', 'cursor', 'userSelect', 'WebkitUserSelect', 'mask', 'maskImage', 'WebkitMaskImage', 'WebkitMask', 'clipPath', 'mixBlendMode', 'isolation', 'willChange', 'contain', 'touchAction', 'outline', 'outlineOffset', 'whiteSpace', 'textOverflow', 'WebkitBackgroundClip', 'backgroundClip', 'backgroundSize', 'backgroundPosition', 'backgroundRepeat', 'gridTemplateColumns', 'gridTemplateRows', 'gridArea', 'gridColumn', 'gridRow', 'placeItems', 'inset', 'verticalAlign', 'listStyle', 'scrollbarWidth', 'appearance', 'resize']);

/** JSX's own whitespace rule for a text child: what React actually renders. */
export function cleanJsxText(value: string): string {
  const lines = value.split(/\r\n|\n|\r/);
  let last = 0;
  lines.forEach((l, i) => {
    if (/[^ \t]/.test(l)) last = i;
  });
  let out = '';
  lines.forEach((line, i) => {
    let l = line.replace(/\t/g, ' ');
    if (i !== 0) l = l.replace(/^[ ]+/, '');
    if (i !== lines.length - 1) l = l.replace(/[ ]+$/, '');
    if (l) {
      if (i !== last) l += ' ';
      out += l;
    }
  });
  return out;
}

function jsxName(n: t.JSXIdentifier | t.JSXMemberExpression | t.JSXNamespacedName): string {
  if (t.isJSXIdentifier(n)) return n.name;
  if (t.isJSXNamespacedName(n)) return `${n.namespace.name}:${n.name.name}`;
  return `${jsxName(n.object)}.${n.property.name}`;
}

function setName(el: t.JSXElement, name: string): void {
  const make = (): t.JSXIdentifier | t.JSXMemberExpression => {
    const parts = name.split('.');
    let node: t.JSXIdentifier | t.JSXMemberExpression = t.jsxIdentifier(parts[0] ?? name);
    for (const part of parts.slice(1)) node = t.jsxMemberExpression(node, t.jsxIdentifier(part));
    return node;
  };
  el.openingElement.name = make();
  if (el.closingElement) el.closingElement.name = make();
}

function attr(el: t.JSXElement, name: string): t.JSXAttribute | undefined {
  return el.openingElement.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && jsxName(a.name) === name);
}

function attrExpr(a: t.JSXAttribute | undefined): t.Expression | null {
  if (!a?.value) return null;
  if (t.isStringLiteral(a.value)) return a.value;
  if (t.isJSXExpressionContainer(a.value) && t.isExpression(a.value.expression)) return a.value.expression;
  return null;
}

/** Splits the static class names of a className value into text classes and the rest, rewriting it in place. */
function hoistTextClasses(a: t.JSXAttribute): string[] {
  const moved: string[] = [];
  const split = (s: string): string => {
    const keep: string[] = [];
    for (const c of s.split(/\s+/).filter(Boolean)) (TEXT_CLASS.test(c) ? moved : keep).push(c);
    return keep.join(' ');
  };
  if (t.isStringLiteral(a.value)) {
    a.value = t.stringLiteral(split(a.value.value));
    return moved;
  }
  if (!t.isJSXExpressionContainer(a.value) || !t.isExpression(a.value.expression)) return moved;
  const e = unwrap(a.value.expression);
  // only unconditional literal parts move: cn('...', cond && '...') keeps the conditional part where it is
  if (t.isCallExpression(e)) {
    for (const [i, arg] of e.arguments.entries()) if (t.isStringLiteral(arg)) e.arguments[i] = t.stringLiteral(split(arg.value));
  } else if (t.isTemplateLiteral(e)) {
    for (const q of e.quasis) {
      const raw = q.value.raw;
      const lead = /^\s/.test(raw) ? ' ' : '';
      const trail = /\s$/.test(raw) ? ' ' : '';
      const kept = split(raw);
      q.value = { raw: kept ? lead + kept + trail : lead || trail, cooked: kept ? lead + kept + trail : lead || trail };
    }
  } else if (t.isStringLiteral(e)) a.value = t.stringLiteral(split(e.value));
  return moved;
}

/** Whether a child expression could render text (a string or number) rather than elements. */
function isTexty(e: t.Expression, nodeProps: Set<string>): 'text' | 'node' | 'element' {
  const x = unwrap(e);
  if (t.isNullLiteral(x) || t.isBooleanLiteral(x)) return 'element';
  if (t.isIdentifier(x) && x.name === 'undefined') return 'element';
  if (containsJSX(x)) return 'element';
  if (t.isIdentifier(x) && (x.name === 'children' || nodeProps.has(x.name))) return 'node';
  if (t.isMemberExpression(x) && t.isIdentifier(x.property, { name: 'children' })) return 'node';
  return 'text';
}

/** The resolution of `var(--name)` inside a style object whose own custom properties define it. */
function resolveCssVars(obj: t.ObjectExpression): boolean {
  const vars = new Map<string, t.Expression>();
  let touched = false;
  for (const p of obj.properties) {
    if (t.isObjectProperty(p) && t.isExpression(p.value)) {
      const key = styleKey(p);
      if (key?.startsWith('--')) vars.set(key, p.value);
    }
  }
  if (!vars.size) return false;
  obj.properties = obj.properties.filter((p) => !(t.isObjectProperty(p) && styleKey(p)?.startsWith('--')));
  for (const p of obj.properties) {
    if (!t.isObjectProperty(p)) continue;
    const v = p.value;
    if (t.isStringLiteral(v)) {
      const m = v.value.match(/^var\((--[\w-]+)\)$/);
      const repl = m ? vars.get(m[1] ?? '') : undefined;
      if (repl) {
        p.value = t.cloneNode(repl, true);
        touched = true;
      }
    }
  }
  return touched || vars.size > 0;
}

/** A px string as a number ('24px' → 24); other units are left for the fidelity report. */
function rnStyleValue(v: t.Expression): t.Expression {
  if (t.isStringLiteral(v)) {
    const px = v.value.match(/^(-?\d*\.?\d+)px$/);
    if (px) return t.numericLiteral(Number(px[1]));
    const rem = v.value.match(/^(-?\d*\.?\d+)rem$/);
    if (rem) return t.numericLiteral(Number(rem[1]) * 16);
  }
  return v;
}

interface RNState {
  rn: Set<string>;
  svg: Set<string>;
  diag: (code: string, severity: Diagnostic['severity'], message: string, node?: t.Node | null) => void;
  nodeProps: Set<string>;
  needsLinking: boolean;
}

function mapElement(path: NodePath<t.JSXElement>, st: RNState): void {
  const el = path.node;
  const name = jsxName(el.openingElement.name);
  if (!/^[a-z]/.test(name) || name.includes('-')) return;
  const hasPressHandler = !!(attr(el, 'onClick') || attr(el, 'onPointerDown') || attr(el, 'onMouseDown') || attr(el, 'onPointerUp'));
  let target: string;
  if (SVG_COMPONENTS[name]) {
    target = SVG_COMPONENTS[name] ?? 'Svg';
    st.svg.add(target);
  } else if (name === 'button' || (hasPressHandler && (VIEW_TAGS.has(name) || TEXT_TAGS.has(name) || name === 'a'))) target = 'Pressable';
  else if (name === 'a') target = 'Pressable';
  else if (name === 'img') target = 'Image';
  else if (name === 'input' || name === 'textarea') target = 'TextInput';
  else if (name === 'canvas') {
    st.diag('rn-canvas', 'error', 'A <canvas> drawn imperatively has no React Native counterpart (Skia draws declaratively).', el);
    target = 'View';
  } else if (name === 'br') {
    path.replaceWith(t.jsxElement(t.jsxOpeningElement(t.jsxIdentifier('Text'), []), t.jsxClosingElement(t.jsxIdentifier('Text')), [t.jsxExpressionContainer(t.stringLiteral('\n'))]));
    st.rn.add('Text');
    return;
  } else if ((name === 'i' || name === 'b') && el.children.some((c) => (t.isJSXText(c) && c.value.trim()) || (t.isJSXExpressionContainer(c) && t.isExpression(c.expression) && isTexty(c.expression, st.nodeProps) === 'text'))) target = 'Text';
  else if (TEXT_TAGS.has(name)) target = 'Text';
  else if (VIEW_TAGS.has(name) || name === 'hr') target = 'View';
  else {
    st.diag('rn-tag', 'warning', `<${name}> has no React Native counterpart; it becomes a View.`, el);
    target = 'View';
  }
  if (!SVG_COMPONENTS[name]) st.rn.add(target);
  setName(el, target);
  if (target === 'Image') {
    const src = attr(el, 'src');
    if (src?.value) {
      const value = attrExpr(src) ?? t.stringLiteral('');
      src.name = t.jsxIdentifier('source');
      src.value = t.jsxExpressionContainer(t.objectExpression([t.objectProperty(t.identifier('uri'), value)]));
    }
    const alt = attr(el, 'alt');
    if (alt) alt.name = t.jsxIdentifier('accessibilityLabel');
  }
  if (target === 'TextInput') {
    const change = attr(el, 'onChange');
    const handler = attrExpr(change);
    if (change && handler) {
      change.name = t.jsxIdentifier('onChangeText');
      change.value = t.jsxExpressionContainer(t.arrowFunctionExpression([t.identifier('text')], t.callExpression(handler, [t.objectExpression([t.objectProperty(t.identifier('target'), t.objectExpression([t.objectProperty(t.identifier('value'), t.identifier('text'))]))])])));
      st.diag('rn-input', 'warning', 'onChange becomes onChangeText with a { target: { value } } stand-in event.', el);
    }
    if (name === 'textarea') el.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('multiline'), null));
  }
  if (name === 'a') {
    const href = attrExpr(attr(el, 'href'));
    if (href && !attr(el, 'onClick')) {
      st.needsLinking = true;
      st.rn.add('Linking');
      el.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('onPress'), t.jsxExpressionContainer(t.arrowFunctionExpression([], t.callExpression(t.memberExpression(t.identifier('Linking'), t.identifier('openURL')), [href])))));
    }
    el.openingElement.attributes = el.openingElement.attributes.filter((a) => !(t.isJSXAttribute(a) && jsxName(a.name) === 'href'));
  }
  if (name === 'canvas' || name === 'img' || name === 'input' || name === 'hr' || name === 'br') el.selfClosing = el.children.length === 0;
  mapAttributes(el, st, !!SVG_COMPONENTS[name]);
}

function mapAttributes(el: t.JSXElement, st: RNState, svg: boolean): void {
  const out: (t.JSXAttribute | t.JSXSpreadAttribute)[] = [];
  for (const a of el.openingElement.attributes) {
    if (t.isJSXSpreadAttribute(a)) {
      out.push(a);
      continue;
    }
    const name = jsxName(a.name);
    if (svg) {
      if (name === 'className') st.diag('rn-svg-class', 'warning', 'className on react-native-svg elements needs NativeWind cssInterop to apply.', a);
      out.push(a);
      continue;
    }
    if (name === 'onClick') {
      a.name = t.jsxIdentifier('onPress');
      checkEventFields(a, st);
      out.push(a);
    } else if (name === 'onPointerDown' || name === 'onMouseDown' || name === 'onTouchStart') {
      a.name = t.jsxIdentifier('onPressIn');
      checkEventFields(a, st);
      out.push(a);
    } else if (name === 'onPointerUp' || name === 'onMouseUp' || name === 'onTouchEnd') {
      a.name = t.jsxIdentifier('onPressOut');
      checkEventFields(a, st);
      out.push(a);
    } else if (name === 'onPointerEnter' || name === 'onMouseEnter') {
      a.name = t.jsxIdentifier('onHoverIn');
      st.diag('rn-hover', 'warning', 'Hover handlers become onHoverIn/onHoverOut, which only fire with a pointer (web, iPad, desktop).', a);
      out.push(a);
    } else if (name === 'onPointerLeave' || name === 'onMouseLeave') {
      a.name = t.jsxIdentifier('onHoverOut');
      out.push(a);
    } else if (name === 'onFocus' || name === 'onBlur' || name === 'onLayout' || name === 'onLoad' || name === 'onChangeText') out.push(a);
    else if (/^on[A-Z]/.test(name)) {
      st.diag('rn-event', 'warning', `${name} has no React Native counterpart and is dropped.`, a);
    } else if (name === 'className' || name === 'key' || name === 'ref' || name === 'style' || name === 'disabled' || name === 'role' || name === 'testID' || name === 'source' || name === 'accessibilityLabel' || name === 'value' || name === 'placeholder' || name === 'multiline' || name === 'children') {
      if (name === 'style') convertStyle(a, st);
      out.push(a);
    } else if (name === 'id') {
      a.name = t.jsxIdentifier('nativeID');
      out.push(a);
    } else if (RN_ARIA.has(name)) out.push(a);
    else if (name === 'dangerouslySetInnerHTML') st.diag('rn-html', 'error', 'dangerouslySetInnerHTML has no React Native counterpart.', a);
    else if (name.startsWith('data-')) {
      st.diag('rn-data-attr', 'info', `${name} is dropped (React Native has no data attributes).`, a);
    } else if (DROP_ATTRS.has(name) || name.startsWith('aria-')) continue;
    else out.push(a);
  }
  el.openingElement.attributes = out;

}

function checkEventFields(a: t.JSXAttribute, st: RNState): void {
  const handler = attrExpr(a);
  if (!handler) return;
  let uses = '';
  t.traverseFast(handler, (n) => {
    if (t.isMemberExpression(n) && t.isIdentifier(n.property) && /^(button|key|clientX|clientY|pageX|pageY|currentTarget|shiftKey|metaKey|ctrlKey|altKey|repeat)$/.test(n.property.name)) uses = n.property.name;
  });
  if (uses) st.diag('rn-event-fields', 'warning', `A press handler reads event.${uses}, which React Native press events do not have.`, a);
}

function convertStyle(a: t.JSXAttribute, st: RNState): void {
  const e = attrExpr(a);
  const obj = e ? unwrap(e) : null;
  if (!t.isObjectExpression(obj)) return;
  if (resolveCssVars(obj)) st.diag('rn-css-vars', 'info', 'CSS custom properties in a style object are resolved to their values.', a);
  obj.properties = obj.properties.filter((p) => {
    if (!t.isObjectProperty(p)) return true;
    const key = styleKey(p);
    if (key && WEB_ONLY_STYLE.has(key)) {
      st.diag('rn-style', 'warning', `style.${key} has no React Native counterpart and is dropped.`, p);
      return false;
    }
    if (key?.startsWith('--')) return false;
    if (t.isExpression(p.value)) p.value = rnStyleValue(p.value);
    return true;
  });
  if (e && e !== obj && a.value && t.isJSXExpressionContainer(a.value)) a.value = t.jsxExpressionContainer(obj);
}

/** Wraps text in a View or Pressable into <Text>, carrying the container's text classes. */
function wrapText(el: t.JSXElement, st: RNState): void {
  const name = jsxName(el.openingElement.name);
  if (!TEXT_HOSTS.has(name)) return;
  const className = attr(el, 'className');
  let textClasses: string[] | null = null;
  const classes = (): string[] => {
    if (textClasses === null) textClasses = className ? hoistTextClasses(className) : [];
    return textClasses;
  };
  const textEl = (children: t.JSXElement['children']): t.JSXElement => {
    st.rn.add('Text');
    const cls = classes();
    const attrs = cls.length ? [t.jsxAttribute(t.jsxIdentifier('className'), t.stringLiteral(cls.join(' ')))] : [];
    return t.jsxElement(t.jsxOpeningElement(t.jsxIdentifier('Text'), attrs), t.jsxClosingElement(t.jsxIdentifier('Text')), children);
  };
  const out: t.JSXElement['children'] = [];
  let run: t.JSXElement['children'] = [];
  const flush = (): void => {
    if (run.length) out.push(textEl(run));
    run = [];
  };
  for (const child of el.children) {
    if (t.isJSXText(child)) {
      const cleaned = cleanJsxText(child.value);
      if (cleaned) run.push(t.jsxText(cleaned));
      continue;
    }
    if (t.isJSXExpressionContainer(child) && t.isExpression(child.expression)) {
      const kind = isTexty(child.expression, st.nodeProps);
      if (kind === 'text') {
        run.push(child);
        continue;
      }
      if (kind === 'node') {
        flush();
        const value = child.expression;
        const test = t.logicalExpression('||', t.binaryExpression('===', t.unaryExpression('typeof', t.cloneNode(value)), t.stringLiteral('string')), t.binaryExpression('===', t.unaryExpression('typeof', t.cloneNode(value)), t.stringLiteral('number')));
        out.push(t.jsxExpressionContainer(t.conditionalExpression(test, textEl([t.jsxExpressionContainer(t.cloneNode(value))]), value)));
        continue;
      }
    }
    flush();
    out.push(child);
  }
  flush();
  el.children = out;
}

/** Emits one module for React Native: same file, same React logic, native elements. */
export function emitReactNative(mod: ModuleIR, node: GraphNode, ctx: RNContext): EmittedFile[] {
  const ast = parseSource(node.code, node.file);
  const program = ast.program;
  program.directives = program.directives.filter((d) => d.value.value !== 'use client');
  const diag: RNState['diag'] = (code, severity, message, n) => {
    const line = n?.loc?.start.line;
    ctx.diagnostics.push({ code, severity, message, file: node.rel, target: 'react-native', ...(line ? { line } : {}) });
  };
  const st: RNState = { rn: new Set(), svg: new Set(), diag, nodeProps: new Set(), needsLinking: false };
  for (const c of mod.components) for (const p of c.props) if (p.kind === 'node') st.nodeProps.add(p.local);

  // imports
  const nextFonts = new Map<string, string>();
  const body: t.Statement[] = [];
  for (const stmt of program.body) {
    if (!t.isImportDeclaration(stmt)) {
      body.push(stmt);
      continue;
    }
    const source = stmt.source.value;
    const resolved = resolveLocal(node.file, source, ctx.project);
    const kind = resolved ? (isSheet(source) ? 'css' : 'local') : classifyImport(source);
    if (kind === 'css') {
      diag('rn-css-file', 'warning', `${source}: a stylesheet has no React Native counterpart; its classes do nothing.`, stmt);
      continue;
    }
    if (kind === 'next-font') {
      for (const s of stmt.specifiers) nextFonts.set(s.local.name, t.isImportSpecifier(s) && t.isIdentifier(s.imported) ? s.imported.name : '');
      continue;
    }
    if (kind === 'next-web') {
      diag(source === 'next/image' ? 'next-image' : 'next-link', 'warning', `${source} becomes React Native's ${source === 'next/image' ? 'Image' : 'Pressable + Linking'}.`, stmt);
      continue;
    }
    if (kind === 'next-app') {
      diag('next-app-api', 'error', `${source} is a Next.js app API, outside a UI component's scope.`, stmt);
      continue;
    }
    if (kind === 'unsupported') {
      diag('unsupported-dependency', 'error', `${unsupportedReason(source)} is app-level or React-only and is not converted.`, stmt);
      continue;
    }
    if (kind === 'react-lib' && !source.startsWith('react-dom')) {
      diag('react-library', 'error', `${source} is a web React library with no React Native counterpart.`, stmt);
      continue;
    }
    if (source === 'react-dom' || source === 'react-dom/client') {
      diag('rn-portal', 'error', 'react-dom (portals, flushSync) has no React Native counterpart.', stmt);
      continue;
    }
    if (kind === 'icons') stmt.source = t.stringLiteral('lucide-react-native');
    if (kind === 'motion') continue;
    if (resolved && !source.startsWith('.')) {
      // aliases (@/lib/utils) become relative paths, so the file works without the web project's tsconfig paths
      const target = toPosix(relative(ctx.project.root, resolved));
      stmt.source = t.stringLiteral(importPath(node.rel, target.replace(/\.(tsx|ts|jsx|js)$/, '.ts')));
    }
    body.push(stmt);
  }
  program.body = body;

  // React's web attribute types as React Native props types
  const rnTypes = new Set<string>();
  t.traverseFast(program, (n) => {
    if (!t.isTSInterfaceDeclaration(n) || !n.extends) return;
    n.extends = n.extends.map((h) => {
      const e = h.expression;
      const base = t.isTSQualifiedName(e) ? e.right.name : t.isIdentifier(e) ? e.name : '';
      if (!/HTMLAttributes$|^SVGProps$|^ComponentProps/.test(base)) return h;
      const rnType = /^(Button|Anchor)HTMLAttributes$/.test(base) ? 'PressableProps' : /^(Input|Textarea)HTMLAttributes$/.test(base) ? 'TextInputProps' : base === 'ImgHTMLAttributes' ? 'ImageProps' : base === 'SVGProps' ? 'SvgProps' : 'ViewProps';
      rnTypes.add(rnType);
      return t.tsExpressionWithTypeArguments(t.identifier(rnType));
    });
  });
  for (const rnType of rnTypes) {
    const source = rnType === 'SvgProps' ? 'react-native-svg' : 'react-native';
    const decl = t.importDeclaration([t.importSpecifier(t.identifier(rnType), t.identifier(rnType))], t.stringLiteral(source));
    decl.importKind = 'type';
    program.body.unshift(decl);
  }

  // next/font loaders: a font family name (it must be loaded with expo-font to show)
  if (nextFonts.size) {
    traverse(ast, {
      CallExpression(p) {
        if (!t.isIdentifier(p.node.callee) || !nextFonts.has(p.node.callee.name)) return;
        const font = nextFontObject(nextFonts.get(p.node.callee.name) ?? '');
        diag('next-font', 'warning', 'next/font becomes a fontFamily name; load the font with expo-font for it to show.', p.node);
        p.replaceWith(t.objectExpression([t.objectProperty(t.identifier('className'), t.stringLiteral('')), t.objectProperty(t.identifier('style'), t.objectExpression([t.objectProperty(t.identifier('fontFamily'), t.stringLiteral(font.family.split(',')[0]?.replace(/'/g, '') ?? ''))]))]));
      },
    });
  }

  // Framer Motion elements become Reanimated ones (hooks go into the component body)
  transformMotion(ast, mod, { rn: st.rn, diag });

  // elements, attributes, then text wrapping (children first, so wrapping sees mapped children)
  traverse(ast, {
    JSXElement: {
      exit(p) {
        mapElement(p, st);
        if (p.node.type === 'JSXElement') wrapText(p.node, st);
      },
    },
  });

  // DOM APIs the native side does not have
  const domUse = new Set<string>();
  t.traverseFast(program, (n) => {
    if (t.isMemberExpression(n) && t.isIdentifier(n.object) && (n.object.name === 'document' || (n.object.name === 'window' && t.isIdentifier(n.property) && /^(addEventListener|matchMedia|getComputedStyle|innerWidth|innerHeight|scrollY|scrollX|location|devicePixelRatio)$/.test(n.property.name)))) domUse.add(n.object.name === 'document' ? 'document' : `window.${(n.property as t.Identifier).name}`);
    if (t.isNewExpression(n) && t.isIdentifier(n.callee) && /^(IntersectionObserver|ResizeObserver|MutationObserver|AudioContext|Image)$/.test(n.callee.name)) domUse.add(n.callee.name);
    if (t.isCallExpression(n) && t.isMemberExpression(n.callee) && t.isIdentifier(n.callee.property) && /^(getBoundingClientRect|getContext|querySelector|querySelectorAll|getElementById)$/.test(n.callee.property.name)) domUse.add(n.callee.property.name);
  });
  if (domUse.size) {
    const blocking = [...domUse].some((d) => d === 'getContext');
    diag('rn-dom-api', blocking ? 'error' : 'warning', `Browser APIs with no React Native counterpart: ${[...domUse].sort().join(', ')}.`, program);
  }

  // GLSL strings become SkSL for react-native-skia's RuntimeEffect
  let shaders = 0;
  traverse(ast, {
    TemplateLiteral(p) {
      if (p.node.expressions.length) {
        const raw = p.node.quasis.map((q) => q.value.raw).join('');
        if (looksLikeGlsl(raw)) diag('rn-glsl-dynamic', 'warning', 'A GLSL template literal with ${} parts is left as GLSL; translate it after interpolation with glslToSksl().', p.node);
        return;
      }
      const raw = p.node.quasis[0]?.value.cooked ?? '';
      if (!looksLikeGlsl(raw)) return;
      const result = glslToSksl(raw);
      for (const d of result.diagnostics) if (d.severity !== 'info') diag(d.code, d.severity, d.message, p.node);
      shaders++;
      p.replaceWith(t.templateLiteral([t.templateElement({ raw: result.sksl.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${'), cooked: result.sksl }, true)], []));
      t.addComment(p.node, 'leading', ' sksl (translated from GLSL by antheo-morph) ', false);
      p.skip();
    },
    StringLiteral(p) {
      if (!looksLikeGlsl(p.node.value) || !/\bvoid\s+main\b|gl_FragColor/.test(p.node.value)) return;
      const result = glslToSksl(p.node.value);
      for (const d of result.diagnostics) if (d.severity !== 'info') diag(d.code, d.severity, d.message, p.node);
      shaders++;
      p.replaceWith(t.stringLiteral(result.sksl));
      p.skip();
    },
  });
  if (shaders) diag('rn-sksl', 'info', `${shaders} GLSL shader source(s) translated to SkSL; wire them up with Skia.RuntimeEffect.Make().`, program);

  // imports for what the file now uses
  const imports: t.ImportDeclaration[] = [];
  const rnNames = [...st.rn].filter((n) => !n.includes('.') && n !== 'AnimatedPressable').sort();
  if (rnNames.length) imports.push(t.importDeclaration(rnNames.map((n) => t.importSpecifier(t.identifier(n), t.identifier(n))), t.stringLiteral('react-native')));
  if (st.svg.size) {
    const named = [...st.svg].filter((n) => n !== 'Svg').sort();
    const specs: (t.ImportDefaultSpecifier | t.ImportSpecifier)[] = [];
    if (st.svg.has('Svg')) specs.push(t.importDefaultSpecifier(t.identifier('Svg')));
    for (const n of named) {
      const imported = n === 'SvgText' ? 'Text' : n === 'SvgImage' ? 'Image' : n;
      specs.push(t.importSpecifier(t.identifier(n), t.identifier(imported)));
    }
    imports.push(t.importDeclaration(specs, t.stringLiteral('react-native-svg')));
  }
  const lastImport = program.body.findIndex((s) => !t.isImportDeclaration(s));
  program.body.splice(lastImport === -1 ? program.body.length : lastImport, 0, ...imports);
  const outPath = node.rel.replace(/\.(ts|tsx|js|jsx)$/, /\.(tsx|jsx)$/.test(node.rel) ? '.tsx' : '.ts');
  return [{ path: outPath, contents: printProgram(program.body), kind: mod.components.length ? 'component' : 'module' }];
}
