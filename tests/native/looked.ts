import assert from 'node:assert/strict';
import * as t from '@babel/types';
import { generate, parseSource } from '../../src/analyzer/parse.js';
import type { Diagnostic } from '../../src/types.js';
import { NATIVE_PASSES } from '../../src/targets/native/passes.js';
import type { NativePass } from '../../src/targets/native/plan.js';
import { throughPasses } from './passes.js';

/** One source file with its styles worked out, asked by the entries of its style sheet. */
export interface Looked {
  code: string;
  diagnostics: Diagnostic[];
  /** an entry of the style sheet, as plain values */
  style: (entry: string) => Record<string, unknown>;
  /** the attributes of the first element of the output with this tag */
  attributes: (tag: string) => Record<string, string>;
  /** the messages with a code */
  said: (code: string) => string[];
  text: (path: string) => string;
}

/** `after`: passes that take the place of the motion pass, to see what the look pass hands on, or keeps when nobody takes it. */
export async function looked(source: string, more: Record<string, string> = {}, after?: readonly NativePass[]): Promise<Looked> {
  const passes = after ? [...NATIVE_PASSES.filter(({ name }) => name !== 'motion'), ...after] : NATIVE_PASSES;
  const { text, diagnostics } = await throughPasses({ 'src.tsx': source, ...more }, passes);
  const code = text('src.tsx');
  const sheets = new Map<string, t.Expression>();
  const elements: t.JSXOpeningElement[] = [];
  t.traverseFast(parseSource(code, 'out.tsx').program, (node) => {
    if (t.isJSXOpeningElement(node)) elements.push(node);
    if (!t.isCallExpression(node) || !t.isMemberExpression(node.callee) || !t.isIdentifier(node.callee.property, { name: 'create' })) return;
    const [object] = node.arguments;
    if (!t.isObjectExpression(object)) return;
    for (const p of object.properties) if (t.isObjectProperty(p) && t.isExpression(p.value)) sheets.set(t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : '', p.value);
  });
  return {
    code, diagnostics, text,
    style(entry) {
      const found = sheets.get(entry);
      assert.ok(found, `there is no style ${entry} in\n${code}`);
      // a font differs by system: the test asks for the one of iOS
      return new Function('Platform', `return (${generate(found).code})`)({ select: ({ ios }: { ios: string }) => ios }) as Record<string, unknown>;
    },
    attributes(tag) {
      const found = elements.find((e) => t.isJSXIdentifier(e.name, { name: tag }));
      assert.ok(found, `there is no <${tag}> in\n${code}`);
      return Object.fromEntries(found.attributes.flatMap((a) => (t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) ? [[a.name.name, a.value ? generate(t.isJSXExpressionContainer(a.value) ? a.value.expression : a.value, { compact: true, jsescOption: { quotes: 'single' } }).code : 'true']] : [])));
    },
    said: (wanted) => diagnostics.filter((d) => d.code === wanted).map((d) => d.message),
  };
}
