import ts from 'typescript';
import { calleeName, eachNode } from './bindings.js';
import { phoneReadsColour, unreadFunction } from './colours.js';
import { isNativeElement } from './components.js';
import type { NativeFinding } from './finding.js';
import { keyOf, memberValue, objectsOf } from './follow.js';
import { originListProblem, parsedFieldProblem } from './parsed-styles.js';
import { lineOf, pathOf, type NativeProgram } from './program.js';
import { HOLE, REANIMATED_STYLE, STYLE_RULES, joinedTransformProblem, joinedValueProblem, styleValueProblem, transformProblem } from './style-table.js';
import { packageComponents, tagExpression } from './uses.js';
import { literalValues } from './values.js';

/** Props that take a colour, on elements, icons and SVG shapes. */
const COLOUR_PROPS = new Set(['color', 'fill', 'stroke', 'stopColor', 'floodColor', 'tintColor', 'placeholderTextColor', 'selectionColor', 'cursorColor', 'selectionHandleColor', 'thumbColor', 'thumbTintColor', 'minimumTrackTintColor', 'maximumTrackTintColor', 'backgroundColor', 'underlayColor', 'shadowColor', 'overlayColor']);
/** Colour words SVG and icons take besides colours. */
const PAINT_WORDS = /^(?:none|currentColor|context-fill|context-stroke|url\(#[^)]+\))$/;

function eachValue(object: ts.ObjectLiteralExpression, visit: (value: ts.Expression) => void): void {
  for (const member of object.properties) {
    const value = memberValue(member);
    if (value) visit(value);
  }
}

const written = (text: string): string => text.replaceAll(HOLE, '…').slice(0, 60);

/** Whether a style is wrapped in `cssVars(…)`: its variables of CSS are there for what stands inside (native-runtime/look-vars). */
function isHandedDown(style: ts.Node): boolean {
  let at = style.parent;
  while (ts.isSpreadAssignment(at) || (ts.isExpression(at) && !ts.isCallExpression(at) && !ts.isFunctionLike(at))) at = at.parent;
  return ts.isCallExpression(at) && ts.isIdentifier(at.expression) && /^cssVars/.test(at.expression.text);
}

/**
 * Style values React Native drops without a word: a colour it cannot read, a length in rem, `calc()`, `var()`, `display:
 * 'grid'`, and properties it does not have. Styles are followed from `style={…}` and `StyleSheet.create` to where their
 * values are written, in whichever emitted file that is (follow.ts); the finding stands there, once. `sources` are the
 * files that parse.
 */
export function styleFindings(program: NativeProgram, sources: Iterable<ts.SourceFile>): NativeFinding[] {
  const out: NativeFinding[] = [];
  const checked = new Set<ts.Node>();
  const report = (code: string, node: ts.Node, message: string): void => {
    out.push({ check: 'names', code, severity: 'error', path: pathOf(program, node), line: lineOf(node), message });
  };

  const value = (property: string, expression: ts.Expression): void => {
    for (const { node, value: literal } of literalValues(program, expression)) {
      if (checked.has(node)) continue;
      const problem = typeof literal === 'string' && literal.includes(HOLE) ? joinedValueProblem(property, literal) : styleValueProblem(property, literal);
      if (!problem) continue;
      checked.add(node);
      const colour = STYLE_RULES[property] === 'colour';
      report(colour ? 'rn-colour' : 'rn-style-value', node, `${property}${/^(?:is|has) /.test(problem) ? '' : ':'} ${problem}, so ${colour ? 'the colour is lost. Write it as hex, rgb() or hsl()' : 'the value is lost. Write one it reads'}.`);
    }
  };

  /** `transform: [{ translateX: 8 }]`, and the shadows, filters and gradients that are written as objects. */
  const parts = (property: string, expression: ts.Expression): void => {
    for (const part of objectsOf(program, expression)) {
      if (checked.has(part)) continue;
      checked.add(part);
      for (const member of part.properties) {
        const key = keyOf(member);
        const held = memberValue(member);
        if (!key || !held) continue;
        if (property === 'transform') {
          const problems = literalValues(program, held).flatMap(({ value: literal }) => (typeof literal === 'string' && literal.includes(HOLE) ? joinedTransformProblem(key, literal) : transformProblem(key, literal)) ?? []);
          const problem = problems[0] ?? (transformProblem(key, 0)?.includes('is not a transform') ? transformProblem(key, 0) : null);
          if (problem) report('rn-style-value', member, `transform: ${problem}, so React Native refuses it. Write one it takes.`);
          continue;
        }
        if (key === 'color') value('color', held);
        else {
          for (const { node, value: literal } of literalValues(program, held)) {
            const problem = checked.has(node) || (typeof literal === 'string' && literal.includes(HOLE)) ? null : parsedFieldProblem(property, key, literal);
            if (!problem) continue;
            checked.add(node);
            report('rn-style-value', node, `${key} of ${property}: ${problem}, so all of ${property === 'dropShadow' ? 'the filter' : property} is lost. Write a value it reads.`);
          }
          parts(key === 'dropShadow' ? key : property, held);
        }
      }
    }
  };

  const object = (style: ts.ObjectLiteralExpression): void => {
    if (checked.has(style)) return;
    checked.add(style);
    for (const member of style.properties) {
      const property = keyOf(member);
      const held = memberValue(member);
      if (!property || !held) continue;
      if (REANIMATED_STYLE.has(property) || (property.startsWith('--') && isHandedDown(style))) continue;
      if (!STYLE_RULES[property]) {
        report('rn-style-name', member, `${property} is not a style property of React Native, so it is ignored. Lay it out or draw it another way.`);
        continue;
      }
      // Reanimated's states of one property: { default: 'white', ':hover': '#eee' }
      const states = objectsOf(program, held).filter((o) => o.properties.some((p) => keyOf(p) === 'default' || keyOf(p)?.startsWith(':')));
      if (states.length) for (const state of states) eachValue(state, (v) => value(property, v));
      else if (property === 'transformOrigin' && ts.isArrayLiteralExpression(held)) {
        const problem = originListProblem(held.elements.map((one) => literalValues(program, one).find(({ value: literal }) => typeof literal !== 'string' || !literal.includes(HOLE))?.value));
        if (problem && !checked.has(held)) report('rn-style-value', held, `transformOrigin: ${problem}, so React Native refuses it. Write one it takes.`);
        checked.add(held);
      } else {
        value(property, held);
        if (STYLE_RULES[property] === 'text') parts(property, held);
      }
    }
  };

  /** A colour given to a prop: an icon's `color`, a shape's `stroke`. */
  const colourProp = (prop: string, held: ts.Expression): void => {
    for (const { node, value: literal } of literalValues(program, held)) {
      if (typeof literal !== 'string' || checked.has(node) || PAINT_WORDS.test(literal)) continue;
      if (literal.includes(HOLE) ? !unreadFunction(literal) : phoneReadsColour(literal)) continue;
      checked.add(node);
      report('rn-colour', node, `${prop}: '${written(literal)}' is not a colour React Native reads, so the colour is lost. Write it as hex, rgb() or hsl().`);
    }
  };

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && calleeName(node) === 'create' && ts.isPropertyAccessExpression(node.expression)) {
      const isSheet = packageComponents(program, node.expression.expression).some((c) => c.module === 'react-native' && c.name === 'StyleSheet');
      const sheet = isSheet ? node.arguments[0] : undefined;
      if (sheet) for (const group of objectsOf(program, sheet)) eachValue(group, (v) => objectsOf(program, v).forEach(object));
      return;
    }
    if (!ts.isJsxAttribute(node) || !ts.isIdentifier(node.name) || !node.initializer) return;
    const tag = tagExpression(node.parent.parent.tagName);
    const components = tag ? packageComponents(program, tag).filter(isNativeElement) : [];
    if (!components.length) return;
    const prop = node.name.text;
    const held = ts.isJsxExpression(node.initializer) ? node.initializer.expression : ts.isStringLiteral(node.initializer) ? node.initializer : undefined;
    if (!held) return;
    if (/^style$|Style$/.test(prop)) objectsOf(program, held).forEach(object);
    else if (COLOUR_PROPS.has(prop) || (prop === 'colors' && components.some((c) => c.module === 'expo-linear-gradient'))) colourProp(prop, held);
  };
  for (const source of sources) eachNode(source, visit);
  return out;
}
