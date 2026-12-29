import { parse, type ParserOptions } from '@babel/parser';
import * as t from '@babel/types';
import type { At, FormAttr, FormComponent, FormContext, FormEvent, FormHook, FormImport, FormNode, FormProp, FormSource, FormStep, FormUnit, NameKind } from '../../src/form/types.js';

/**
 * Builds forms for tests from compact text, so a test reads like the two components it compares. One part per line that
 * starts at the margin; a part goes on over indented lines:
 *
 *   import { cn } from '@/lib/utils'
 *   module const sizes = { sm: 1 }
 *   type Item = { id: string }
 *   context Theme = 'light'
 *   component Switch({ checked, onChange }: { checked?: boolean; onChange?: (v: boolean) => void })
 *   cell on: boolean = false            lazy cell: `lazy on = make()`
 *   reducer state, dispatch = reduce, { open: false }
 *   derived label = on ? 'On' : 'Off'   memo label = …, with its list: memo label [on] = …, function f mount = …
 *   taken { a, b } = split(x)
 *   element root
 *   box timer = undefined
 *   function toggle = () => { $write(on, !on) }
 *   effect after [on] { … }             after | before | render, then a list, mount, every or tracked
 *   id uid
 *   uses theme = Theme                  a context read
 *   provide Theme = value
 *   hook { open } = useOpen(false)
 *   expose { focus() { … } }
 *   run { … }
 *   forwards root
 *   view <button on:click={toggle}>{label}</button>
 *   hook-def useOpen(initial)           its steps, then `returns …`
 *
 * The view is JSX with HTML names: `on:click`, `on:click-prevent-stop` (modifiers), `on:click-capture`; `motion.div`
 * keeps its motion props apart; a ternary, `&&` and `.map` are the form's `when` and `each`; `key` outside a list is
 * `keyed`; <Presence>, <Portal to={…}>, <Html value={…}> and <Slot name="…" args={[…]}> are themselves.
 */
const PLUGINS: ParserOptions['plugins'] = ['typescript', 'jsx'];
const KEYWORDS = ['import', 'module', 'type', 'context', 'component', 'private', 'default', 'hook-def', 'listens', 'cell', 'lazy', 'reducer', 'derived', 'memo', 'taken', 'element', 'box', 'function', 'effect', 'id', 'uses', 'provide', 'hook', 'expose', 'run', 'forwards', 'view', 'returns', 'style', 'unread'];
const MOTION = new Set(['initial', 'animate', 'exit', 'transition', 'variants', 'whileHover', 'whileTap', 'whileInView', 'whileFocus', 'whileDrag', 'layout', 'layoutId', 'drag', 'custom', 'viewport', 'dragConstraints']);
const MODIFIERS = new Set(['stop', 'prevent', 'self', 'once']);

interface Part { keyword: string; rest: string; line: number; column: number }

function split(text: string): Part[] {
  const lines = text.split('\n');
  const margin = Math.min(...lines.filter((l) => l.trim()).map((l) => /^ */.exec(l)![0].length));
  const parts: Part[] = [];
  lines.forEach((raw, i) => {
    const own = raw.slice(margin);
    const word = /^([a-z-]+)\b/.exec(own)?.[1];
    if (word && KEYWORDS.includes(word)) {
      parts.push({ keyword: word, rest: own.slice(word.length), line: i + 1, column: margin + word.length });
    } else if (own.trim()) {
      const last = parts.at(-1);
      if (!last) throw new Error(`line ${i + 1} starts with no known part: ${own}`);
      last.rest += `\n${raw}`;
    }
  });
  return parts;
}

export function unit(source: FormSource, text: string, file = source === 'react' ? 'Component.tsx' : source === 'vue' ? 'Component.vue' : source === 'svelte' ? 'Component.svelte' : 'component.ts'): FormUnit {
  const out: FormUnit = { file, source, reads: source.startsWith('react') ? 'snapshot' : 'live', imports: [], module: [], types: [], contexts: [], components: [], hooks: [], styles: [], unread: [] };
  let component: FormComponent | null = null;
  let hook: FormHook | null = null;

  for (const part of split(text)) {
    /** Parses with the text's own places: `before` is code put in front, which the places leave out. */
    const statements = (before: string, code = part.rest): t.Statement[] =>
      parse(before + code, { sourceType: 'module', plugins: PLUGINS, startLine: part.line, startColumn: Math.max(0, part.column - before.length), sourceFilename: file, createParenthesizedExpressions: true, allowAwaitOutsideFunction: true }).program.body;
    const at = (node?: t.Node | null): At => {
      const loc = node?.loc;
      return loc ? { file, line: loc.start.line, column: loc.start.column, endLine: loc.end.line, endColumn: loc.end.column } : { file, line: part.line, column: 0, endLine: part.line, endColumn: 0 };
    };
    const declare = (): { id: t.LVal; name: string; type: t.TSType | null; init: t.Expression | null } => {
      const [s] = statements('let ');
      const d = (s as t.VariableDeclaration).declarations[0]!;
      const note = 'typeAnnotation' in d.id && t.isTSTypeAnnotation(d.id.typeAnnotation) ? d.id.typeAnnotation.typeAnnotation : null;
      return { id: d.id as t.LVal, name: t.isIdentifier(d.id) ? d.id.name : '', type: note, init: d.init ?? null };
    };
    const expression = (code = part.rest): t.Expression => {
      const [s] = statements('(', `${code})`);
      const e = (s as t.ExpressionStatement).expression;
      return t.isParenthesizedExpression(e) ? e.expression : e;
    };
    /** The dependency list between a name and its `=`, taken out of the text and blanked, so places stay right. */
    const listOf = (): t.Expression[] | 'mount' | null => {
      const m = /^(\s*\w+\s+)(\[[^\]]*\]|mount)(?=\s*=)/.exec(part.rest);
      if (!m) return null;
      const list = m[2] === 'mount' ? 'mount' : ((expression(m[2]) as t.ArrayExpression).elements as t.Expression[]);
      part.rest = m[1]! + ' '.repeat(m[2]!.length) + part.rest.slice(m[0].length);
      return list;
    };
    const owner = (): { steps: FormStep[]; names: Map<string, NameKind> } => {
      const o = hook ?? component;
      if (!o) throw new Error(`line ${part.line}: \`${part.keyword}\` needs a component or hook before it`);
      return o;
    };
    const step = (s: FormStep, names: [string, NameKind][] = []): void => {
      const o = owner();
      o.steps.push(s);
      for (const [n, k] of names) o.names.set(n, k);
    };

    switch (part.keyword) {
      case 'import': {
        const [s] = statements('import');
        const d = s as t.ImportDeclaration;
        const from = d.source.value;
        if (!d.specifiers.length) out.imports.push({ from, imported: '', local: '', typeOnly: false });
        for (const x of d.specifiers) {
          const imported = t.isImportDefaultSpecifier(x) ? 'default' : t.isImportNamespaceSpecifier(x) ? '*' : t.isIdentifier(x.imported) ? x.imported.name : x.imported.value;
          out.imports.push({ from, imported, local: x.local.name, typeOnly: d.importKind === 'type' } satisfies FormImport);
        }
        break;
      }
      case 'module':
        out.module.push(...statements(''));
        break;
      case 'type':
        out.types.push(...statements('type'));
        break;
      case 'context': {
        const { name, type, init } = declare();
        out.contexts.push({ name, exported: true, type, fallback: init, at: at() } satisfies FormContext);
        break;
      }
      case 'component':
      case 'private':
      case 'default': {
        const text = part.keyword === 'component' ? part.rest : part.rest.replace(/^\s*component\b/, '');
        const [s] = statements('function', `${text} {}`);
        const fn = s as t.FunctionDeclaration;
        hook = null;
        component = { name: fn.id!.name, exported: part.keyword !== 'private', isDefault: part.keyword === 'default', props: [], rest: null, attributesOf: null, typeParams: null, forwards: null, steps: [], names: new Map(), view: { kind: 'group', children: [], at: at() }, at: at(fn) };
        const [param] = fn.params;
        if (t.isObjectPattern(param)) readProps(param, component, at, out.reads === 'live');
        out.components.push(component);
        break;
      }
      case 'hook-def': {
        const [s] = statements('function', `${part.rest} {}`);
        const fn = s as t.FunctionDeclaration;
        component = null;
        hook = { name: fn.id!.name, exported: true, params: fn.params, steps: [], names: new Map(), returns: null, at: at(fn) };
        for (const n of fn.params.flatMap((p) => Object.keys(t.getBindingIdentifiers(p)))) hook.names.set(n, 'prop');
        out.hooks.push(hook);
        break;
      }
      case 'returns':
        hook!.returns = expression();
        break;
      case 'cell':
      case 'lazy': {
        const { name, type, init } = declare();
        step({ kind: 'cell', name, init, lazy: part.keyword === 'lazy', type, at: at() }, [[name, 'cell']]);
        break;
      }
      case 'reducer': {
        const m = /^\s*(\w+)\s*,\s*(\w+)\s*=([\s\S]*)$/.exec(part.rest)!;
        const both = expression(`[${m[3]!}]`) as t.ArrayExpression;
        step({ kind: 'reducer', name: m[1]!, dispatch: m[2]!, reduce: both.elements[0] as t.Expression, init: both.elements[1] as t.Expression, at: at() }, [[m[1]!, 'cell'], [m[2]!, 'function']]);
        break;
      }
      case 'derived':
      case 'memo': {
        const deps = listOf();
        const { name, type, init } = declare();
        step({ kind: 'derived', name, value: init!, memo: part.keyword === 'memo', type, ...(deps && { deps }), at: at() }, [[name, 'derived']]);
        break;
      }
      case 'taken': {
        const { id, init } = declare();
        const names = Object.keys(t.getBindingIdentifiers(id));
        step({ kind: 'taken', pattern: id, names, value: init!, at: at() }, names.map((n) => [n, 'derived']));
        break;
      }
      case 'element': {
        const { name, type } = declare();
        step({ kind: 'element', name, type, at: at() }, [[name, 'element']]);
        break;
      }
      case 'box': {
        const { name, type, init } = declare();
        step({ kind: 'box', name, init, type, at: at() }, [[name, 'box']]);
        break;
      }
      case 'function': {
        const deps = listOf();
        const { name, init } = declare();
        step({ kind: 'function', name, node: init as t.ArrowFunctionExpression, ...(deps && { deps }), at: at(init) }, [[name, 'function']]);
        break;
      }
      case 'effect': {
        const m = /^\s*(after|before|render)\s+(mount|every|tracked|\[[^\]]*\])\s*([\s\S]*)$/.exec(part.rest)!;
        const when = m[1] === 'after' ? 'after-paint' : m[1] === 'before' ? 'before-paint' : 'render';
        const deps = m[2]!.startsWith('[') ? ((expression(m[2]!) as t.ArrayExpression).elements as t.Expression[]) : (m[2] as 'mount' | 'every' | 'tracked');
        const skipped = part.rest.length - m[3]!.length;
        const [s] = statements('async function f()', `${' '.repeat(Math.max(0, skipped - 18))}${m[3]!}`);
        step({ kind: 'effect', when, deps, body: (s as t.FunctionDeclaration).body, at: at(s) });
        break;
      }
      case 'id': {
        const { name } = declare();
        step({ kind: 'id', name, at: at() }, [[name, 'id']]);
        break;
      }
      case 'uses': {
        const { name, init } = declare();
        step({ kind: 'context', name, context: (init as t.Identifier).name, at: at() }, [[name, 'context']]);
        break;
      }
      case 'provide': {
        const { name, init } = declare();
        step({ kind: 'provide', context: name, value: init!, at: at() });
        break;
      }
      case 'hook': {
        const { id, init } = declare();
        const names = Object.keys(t.getBindingIdentifiers(id));
        step({ kind: 'hook', names, pattern: id, call: init as t.CallExpression, at: at() }, names.map((n) => [n, 'hook']));
        break;
      }
      case 'expose':
        step({ kind: 'expose', members: expression() as t.ObjectExpression, at: at() });
        break;
      case 'run':
        step({ kind: 'run', statements: (statements('')[0] as t.BlockStatement).body, at: at() });
        break;
      case 'listens': {
        const prop = component!.props.find((p) => p.name === part.rest.trim());
        if (!prop) throw new Error(`line ${part.line}: ${component!.name} has no prop${part.rest}`);
        prop.listener = true;
        break;
      }
      case 'forwards':
        component!.forwards = part.rest.trim();
        break;
      case 'style':
        out.styles.push({ css: part.rest.trim(), scoped: true, at: at() });
        break;
      case 'unread':
        out.unread.push({ code: 'test', message: part.rest.trim(), at: at() });
        break;
      case 'view':
        component!.view = group(readChild(expression(), component!, at), at());
        break;
    }
  }
  return out;
}

function readProps(param: t.ObjectPattern, component: FormComponent, at: (n?: t.Node | null) => At, live: boolean): void {
  const note = t.isTSTypeAnnotation(param.typeAnnotation) ? param.typeAnnotation.typeAnnotation : null;
  component.propsType = note;
  const members = t.isTSTypeLiteral(note) ? note.members : [];
  for (const p of param.properties) {
    if (t.isRestElement(p)) {
      component.rest = (p.argument as t.Identifier).name;
      component.names.set(component.rest, 'rest');
      continue;
    }
    const name = (p.key as t.Identifier).name;
    const said = members.find((m): m is t.TSPropertySignature => t.isTSPropertySignature(m) && t.isIdentifier(m.key, { name }));
    const type = said?.typeAnnotation && t.isTSTypeAnnotation(said.typeAnnotation) ? said.typeAnnotation.typeAnnotation : null;
    const isNode = (x: t.TSType | null): boolean => t.isTSTypeReference(x) && t.isIdentifier(x.typeName, { name: 'ReactNode' });
    // `ReactNode | string`: a side that takes a text under the same name; one that takes markup alone has no type for it
    const markup = (t.isTSUnionType(type) ? type.types : [type]).some(isNode);
    component.props.push({ name, type: live && isNode(type) ? null : type, optional: said ? !!said.optional : true, fallback: t.isAssignmentPattern(p.value) ? p.value.right : null, markup, at: at(p) } satisfies FormProp);
    component.names.set(name, 'prop');
  }
}

const group = (children: FormNode[], at: At): FormNode => (children.length === 1 ? children[0]! : { kind: 'group', children, at });

function readChild(raw: t.Expression | t.JSXText, c: FormComponent, at: (n?: t.Node | null) => At): FormNode[] {
  const node = t.isParenthesizedExpression(raw) ? raw.expression : raw;
  const here = at(node);
  if (t.isJSXElement(node)) return [readElement(node, c, at)];
  if (t.isJSXFragment(node)) return [{ kind: 'group', children: readChildren(node, c, at), at: here }];
  if (t.isStringLiteral(node)) return node.value ? [{ kind: 'text', value: node.value, at: here }] : [];
  if (t.isNumericLiteral(node)) return [{ kind: 'text', value: String(node.value), at: here }];
  const nothing = t.isIdentifier(node) && node.name === 'undefined';
  if (nothing || t.isNullLiteral(node) || t.isBooleanLiteral(node) || t.isJSXEmptyExpression(node)) return [];
  if (t.isIdentifier(node) && c.props.some((p) => p.name === node.name && p.markup)) return [{ kind: 'slot', name: node.name, args: [], fallback: [], at: here }];
  if (t.isCallExpression(node) && !node.arguments.length && t.isIdentifier(node.callee)) {
    const { name } = node.callee;
    if (c.props.some((p) => p.name === name && p.markup)) return [{ kind: 'slot', name, args: [], called: true, fallback: [], at: here }];
  }
  if (t.isConditionalExpression(node) && [node.consequent, node.alternate].some(holdsMarkup)) {
    return [{ kind: 'when', branches: [{ test: node.test, children: readChild(node.consequent, c, at) }, { test: null, children: readChild(node.alternate, c, at) }], at: here }];
  }
  if (t.isLogicalExpression(node, { operator: '&&' }) && holdsMarkup(node.right)) {
    return [{ kind: 'when', branches: [{ test: node.left, children: readChild(node.right, c, at) }, { test: null, children: [{ kind: 'value', expr: node.left, at: here }] }], at: here }];
  }
  if (t.isCallExpression(node) && t.isMemberExpression(node.callee) && t.isIdentifier(node.callee.property, { name: 'map' }) && t.isArrowFunctionExpression(node.arguments[0])) {
    const fn = node.arguments[0];
    const body = t.isBlockStatement(fn.body) ? fn.body.body : null;
    const shown = body ? (body.at(-1) as t.ReturnStatement).argument! : (fn.body as t.Expression);
    if (holdsMarkup(shown)) {
      const markup = t.isParenthesizedExpression(shown) ? shown.expression : shown;
      const key = t.isJSXElement(markup) ? keyOf(markup) : null;
      const [item, index] = fn.params;
      return [{ kind: 'each', list: node.callee.object as t.Expression, item: (item as t.LVal | undefined) ?? null, index: t.isIdentifier(index) ? index.name : null, key, locals: (body?.slice(0, -1) ?? []) as t.VariableDeclaration[], children: t.isJSXElement(markup) ? [readElement(markup, c, at, true)] : readChild(markup, c, at), at: here }];
    }
  }
  return [{ kind: 'value', expr: node as t.Expression, at: here }];
}

function holdsMarkup(node: t.Node): boolean {
  let found = false;
  t.traverseFast(node, (n) => {
    if (t.isJSXElement(n) || t.isJSXFragment(n)) found = true;
  });
  return found;
}

function readChildren(node: t.JSXElement | t.JSXFragment, c: FormComponent, at: (n?: t.Node | null) => At): FormNode[] {
  return t.react.buildChildren(node as t.JSXElement).flatMap((k) => readChild(k as t.Expression, c, at));
}

function nameOf(n: t.JSXOpeningElement['name']): string {
  if (t.isJSXMemberExpression(n)) return `${nameOf(n.object)}.${n.property.name}`;
  if (t.isJSXNamespacedName(n)) return `${n.namespace.name}:${n.name.name}`;
  return n.name;
}

function keyOf(node: t.JSXElement): t.Expression | null {
  for (const a of node.openingElement.attributes) if (t.isJSXAttribute(a) && a.name.name === 'key') return valueOf(a) as t.Expression;
  return null;
}

function valueOf(a: t.JSXAttribute): t.Expression | true {
  if (!a.value) return true;
  if (t.isJSXExpressionContainer(a.value)) return t.isParenthesizedExpression(a.value.expression) ? a.value.expression.expression : (a.value.expression as t.Expression);
  return a.value as t.StringLiteral;
}

function readElement(node: t.JSXElement, c: FormComponent, at: (n?: t.Node | null) => At, inList = false): FormNode {
  const here = at(node);
  const name = nameOf(node.openingElement.name);
  const attrs: FormAttr[] = [];
  const motion: { name: string; value: t.Expression; after?: number; at: At }[] = [];
  const events: FormEvent[] = [];
  let ref: t.Expression | null = null;
  let html: t.Expression | null = null;
  const moves = name.startsWith('motion.');
  // beside a spread the order counts, and the readers say it there
  const ordered = node.openingElement.attributes.some((a) => t.isJSXSpreadAttribute(a));
  const after = (): { after?: number } => (ordered ? { after: attrs.length } : {});
  for (const a of node.openingElement.attributes) {
    if (t.isJSXSpreadAttribute(a)) {
      attrs.push({ name: '...', value: a.argument, at: at(a) });
      continue;
    }
    const own = nameOf(a.name as t.JSXIdentifier);
    const value = valueOf(a);
    if (own === 'key') continue;
    if (own === 'ref') ref = value as t.Expression;
    else if (own === 'html') html = value as t.Expression;
    else if (own.startsWith('on:')) {
      const [event = '', ...rest] = own.slice(3).split('-');
      events.push({ name: event, handler: value as t.Expression, capture: rest.includes('capture'), passive: rest.includes('passive'), first: rest.filter((m): m is 'stop' => MODIFIERS.has(m)), ...after(), at: at(a) });
    } else if (moves && MOTION.has(own)) motion.push({ name: own, value: value === true ? t.booleanLiteral(true) : value, ...after(), at: at(a) });
    else attrs.push({ name: own, value, at: at(a) });
  }
  const children = readChildren(node, c, at);
  const attr = (n: string): t.Expression | null => {
    const v = attrs.find((x) => x.name === n)?.value;
    return v && v !== true ? v : null;
  };
  let out: FormNode;
  if (name === 'Presence') out = { kind: 'presence', attrs, children, at: here };
  else if (name === 'Portal') out = { kind: 'portal', to: attr('to'), children, at: here };
  else if (name === 'Slot') out = { kind: 'slot', name: (attr('name') as t.StringLiteral).value, args: ((attr('args') as t.ArrayExpression | null)?.elements ?? []) as t.Expression[], fallback: children, at: here };
  else if (/^[A-Z]/.test(name)) out = { kind: 'component', name, picks: null, props: attrs, events, ref, slots: children.length ? [{ name: 'children', args: [], children }] : [], at: here };
  else out = { kind: 'element', tag: moves ? name.slice(7) : name, attrs, events, ref, motion: moves ? { props: motion } : null, children: html ? [{ kind: 'html', value: html, at: here }] : children, at: here };
  const key = inList ? null : keyOf(node);
  return key ? { kind: 'keyed', key, children: [out], at: here } : out;
}
