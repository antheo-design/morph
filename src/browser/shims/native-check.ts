/**
 * native-check/index.ts for the browser build. The checks of React Native output ask TypeScript, and check types against
 * the React Native packages; the playground has neither. It reads the output with Babel and finds what breaks a screen at
 * once (a file that does not parse, an HTML tag, text outside Text), and says that the rest was not checked. The CLI
 * runs every check.
 */
import { parse } from '@babel/parser';
import * as t from '@babel/types';
import type { NativeFinding } from '../../native-check/finding.js';
import type { NativeCheckResult } from '../../native-check/index.js';
import type { EmittedFile } from '../../types.js';
import { errorMessage } from '../../utils/errors.js';

export type { NativeCheckName, NativeFinding } from '../../native-check/finding.js';
export type { NativeCheckOptions, NativeCheckResult } from '../../native-check/index.js';

/** Elements that put their children in a native view, by the names the emitter imports them under. */
const VIEWS = new Set(['View', 'Pressable', 'Animated.View', 'AnimatedPressable', 'TouchableOpacity', 'ScrollView', 'SafeAreaView']);

function nameOf(tag: t.JSXOpeningElement['name']): string {
  if (t.isJSXIdentifier(tag)) return tag.name;
  if (t.isJSXNamespacedName(tag)) return `${tag.namespace.name}:${tag.name.name}`;
  return `${nameOf(tag.object)}.${tag.property.name}`;
}

function read(file: EmittedFile): NativeFinding[] {
  const found: NativeFinding[] = [];
  const add = (code: string, node: t.Node, message: string): void => {
    // the text between two tags starts where the first one ends, often a line or more above its first word
    const above = t.isJSXText(node) ? (/^\s*/.exec(node.value)?.[0].split('\n').length ?? 1) - 1 : 0;
    found.push({ check: 'text', code, severity: 'error', path: file.path, line: node.loc ? node.loc.start.line + above : null, message });
  };
  let ast: t.File;
  try {
    ast = parse(file.contents, { sourceType: 'module', plugins: ['typescript', 'jsx'] });
  } catch (error) {
    return [{ check: 'scope', code: 'rn-syntax', severity: 'error', path: file.path, line: null, message: `The file does not parse: ${errorMessage(error)}` }];
  }
  t.traverseFast(ast, (node) => {
    if (!t.isJSXElement(node)) return;
    const name = nameOf(node.openingElement.name);
    if (/^[a-z]/.test(name) && !name.includes('.')) add('rn-web-tag', node, `<${name}> is an HTML tag, which React Native does not have, so rendering it throws. Use a native element.`);
    if (!VIEWS.has(name)) return;
    for (const child of node.children) {
      const text = t.isJSXText(child) ? child.value.trim() : t.isJSXExpressionContainer(child) && (t.isStringLiteral(child.expression) || t.isNumericLiteral(child.expression)) ? String(child.expression.value) : t.isJSXExpressionContainer(child) && t.isTemplateLiteral(child.expression) ? child.expression.quasis.map((q) => q.value.raw).join('…') : '';
      if (text) add('rn-text', child, `"${text.replace(/\s+/g, ' ').slice(0, 50)}" is bare text inside <${name}>, which React Native does not draw. Put it inside <Text>.`);
    }
  });
  return found;
}

export function checkNative(files: readonly EmittedFile[]): NativeCheckResult {
  return { findings: files.filter((f) => /\.tsx?$/.test(f.path)).flatMap(read), untyped: 'a browser has no React Native packages to check it against. The CLI checks names, scope and types as well.' };
}
