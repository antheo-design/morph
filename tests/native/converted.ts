import assert from 'node:assert/strict';
import * as t from '@babel/types';
import prettier from 'prettier';
import { generate, parseSource } from '../../src/analyzer/parse.js';
import type { Diagnostic } from '../../src/types.js';
import { NATIVE_PASSES } from '../../src/targets/native/passes.js';
import { throughPasses } from './passes.js';
import { jsxText } from '../../src/targets/native/elements/shows.js';

/** One source file converted to React Native, asked by component. */
export interface Converted {
  code: string;
  diagnostics: Diagnostic[];
  /** Fails unless what the component returns is this markup, however either is laid out. */
  is: (component: string, markup: string) => void;
  /** Fails unless these are the statements of the component before it returns, however either is laid out. */
  does: (component: string, statements: string) => void;
  /** the messages with a code, as `severity line` */
  said: (code: string) => string[];
}

/** What the look pass writes on elements has its own tests: here the classes stay, so that each test reads what an element became. */
const PASSES = NATIVE_PASSES.filter((pass) => pass.name !== 'look');

export async function converted(source: string, more: Record<string, string> = {}): Promise<Converted> {
  const { text, diagnostics } = await throughPasses({ 'src.tsx': source, ...more }, PASSES);
  const code = await prettier.format(text('src.tsx'), { parser: 'typescript', singleQuote: true, printWidth: 120, trailingComma: 'all' });
  return {
    code,
    diagnostics,
    is: (component, markup) => assert.equal(flat(returnedBy(code, component)), flat(expression(markup)), `${component}:\n${code}`),
    does: (component, statements) => assert.deepEqual(plain(functionOf(code, component).body.body.filter((s) => !t.isReturnStatement(s))), plain(parseSource(statements, 'expected.tsx').program.body), `${component}:\n${code}`),
    said: (wanted) => diagnostics.filter((d) => d.code === wanted).map((d) => `${d.severity} ${d.line}`),
  };
}

function expression(code: string): t.Expression {
  const [statement] = parseSource(`(${code});`, 'expected.tsx').program.body;
  assert.ok(t.isExpressionStatement(statement));
  return statement.expression;
}

function functionOf(code: string, name: string): t.FunctionDeclaration {
  const found: t.FunctionDeclaration[] = [];
  t.traverseFast(parseSource(code, 'actual.tsx').program, (node) => {
    if (t.isFunctionDeclaration(node) && node.id?.name === name) found.push(node);
  });
  const [only] = found;
  assert.ok(only, `no function ${name} in\n${code}`);
  return only;
}

function returnedBy(code: string, component: string): t.Expression {
  const last = functionOf(code, component).body.body.findLast((s) => t.isReturnStatement(s));
  assert.ok(t.isReturnStatement(last) && last.argument, `${component} returns nothing in\n${code}`);
  return last.argument;
}

const plain = (statements: readonly t.Statement[]): string[] => statements.map((s) => generate(s, { compact: true, comments: false, jsescOption: { quotes: 'single' } }).code);

/** Markup on one line, with text as React reads it: layout says nothing, white space that shows does. */
function flat(node: t.Node): string {
  if (t.isJSXElement(node)) {
    const name = generate(node.openingElement.name).code;
    const attributes = node.openingElement.attributes.map((a) => ` ${attribute(a)}`).join('');
    return `<${name}${attributes}>${children(node.children)}</${name}>`;
  }
  if (t.isJSXFragment(node)) return `<>${children(node.children)}</>`;
  if (t.isParenthesizedExpression(node)) return flat(node.expression);
  if (t.isConditionalExpression(node)) return `${flat(node.test)} ? ${flat(node.consequent)} : ${flat(node.alternate)}`;
  if (t.isLogicalExpression(node)) return `${flat(node.left)} ${node.operator} ${flat(node.right)}`;
  if (t.isArrowFunctionExpression(node) && t.isExpression(node.body)) return `(${node.params.map(flat).join(', ')}) => ${flat(node.body)}`;
  if (t.isCallExpression(node)) return `${flat(node.callee)}(${node.arguments.map(flat).join(', ')})`;
  return generate(node, { compact: true, comments: false, jsescOption: { quotes: 'single' } }).code;
}

function attribute(node: t.JSXAttribute | t.JSXSpreadAttribute): string {
  if (t.isJSXSpreadAttribute(node)) return `{...${flat(node.argument)}}`;
  const name = generate(node.name).code;
  if (!node.value) return name;
  if (t.isStringLiteral(node.value)) return `${name}=${JSON.stringify(node.value.value)}`;
  return t.isJSXExpressionContainer(node.value) ? `${name}={${flat(node.value.expression)}}` : `${name}=${generate(node.value).code}`;
}

function children(nodes: readonly t.Node[]): string {
  const out: string[] = [];
  let text = '';
  const end = (): void => {
    if (text) out.push(JSON.stringify(text));
    text = '';
  };
  for (const node of nodes) {
    if (t.isJSXText(node)) text += jsxText(node.value);
    else if (t.isJSXExpressionContainer(node) && t.isStringLiteral(node.expression)) text += node.expression.value;
    else if (t.isJSXExpressionContainer(node) && t.isJSXEmptyExpression(node.expression)) continue;
    else {
      end();
      out.push(t.isJSXExpressionContainer(node) ? `{${flat(node.expression)}}` : flat(node));
    }
  }
  end();
  return out.join('');
}
