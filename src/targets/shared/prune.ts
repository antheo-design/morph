import { parseExpression } from '@babel/parser';
import * as t from '@babel/types';
import type { NodePath } from '@babel/traverse';
import { traverse } from '../../analyzer/parse.js';

/**
 * Dead-code pruning for generated single-file components. Emission is driven by what the React source declared, so a
 * value whose only reader was dropped on the way (a prop of a coordinating wrapper, a dependency list, a props
 * interface the component flattened) is still declared. This removes, from a component's script blocks, every
 * top-level declaration nothing reads, and says which names the markup reads so the imports can follow.
 */

/** What is safe to drop when nobody reads the result: no effect beyond building a value. */
export interface PurityRules {
  /** callee names (`ref`, `$state.raw`, `useId`) that only build a value */
  calls: ReadonlySet<string>;
  /** an expression of the emitter's own making that is safe to drop although it is not built from the above */
  also?: (e: t.Node) => boolean;
  /**
   * callee names whose argument is not run where the value is declared, only when it is read (Svelte's `$derived`, which
   * is lazy): a call of one of them is safe to drop whatever its argument does, as Vue's `computed(() => …)` is
   */
  lazy?: ReadonlySet<string>;
  /**
   * the props declaration (`const { a, b } = defineProps<Props>()`, `let { a } = $props()`): a prop it destructures and
   * nothing reads is taken out of the destructuring; when none is left the declaration becomes the bare call
   * ('call', for Vue, where the call itself declares the props) or an empty destructuring that keeps its type ('empty',
   * for Svelte, where `$props()` must initialize a declaration: `let {}: Props = $props()`), so the component still
   * declares what its callers pass. A prop whose default calls one of `declares` (`$bindable()`) always stays: the
   * default is what makes it bindable.
   */
  props?: { calls: ReadonlySet<string>; whenUnread: 'call' | 'empty'; declares?: ReadonlySet<string> };
}

const PURE_NEW = new Set(['Set', 'Map', 'WeakMap', 'WeakSet', 'Date', 'RegExp', 'Array', 'Object', 'Float32Array', 'Float64Array', 'Uint8Array', 'Uint8ClampedArray', 'Uint16Array', 'Uint32Array', 'Int8Array', 'Int16Array', 'Int32Array']);
/** Methods of a string or array literal that only build a new value. */
const PURE_METHODS = new Set(['split', 'join', 'slice', 'concat', 'trim', 'toLowerCase', 'toUpperCase', 'padStart', 'padEnd', 'repeat']);
/** Namespaces whose functions only compute a value (`Math.max`, `JSON.stringify`, `Array.from`), and the `Object` ones that do. */
const PURE_STATIC = new Set(['Math', 'JSON', 'Number', 'String', 'Array', 'Boolean']);
const PURE_OBJECT = new Set(['Object.keys', 'Object.values', 'Object.entries', 'Object.fromEntries', 'Object.freeze']);

function calleeName(callee: t.Node): string | null {
  if (t.isIdentifier(callee)) return callee.name;
  if (t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.object) && t.isIdentifier(callee.property)) return `${callee.object.name}.${callee.property.name}`;
  return null;
}

/** Whether evaluating the expression only builds a value (so a binding nobody reads may go). */
export function isPure(e: t.Node | null | undefined, rules: PurityRules): boolean {
  if (!e) return true;
  if (rules.also?.(e)) return true;
  if (t.isStringLiteral(e) || t.isNumericLiteral(e) || t.isBooleanLiteral(e) || t.isNullLiteral(e) || t.isBigIntLiteral(e) || t.isRegExpLiteral(e)) return true;
  if (t.isIdentifier(e) || t.isArrowFunctionExpression(e) || t.isFunctionExpression(e) || t.isThisExpression(e)) return true;
  if (t.isTemplateLiteral(e)) return e.expressions.every((x) => isPure(x, rules));
  if (t.isTSAsExpression(e) || t.isTSSatisfiesExpression(e) || t.isTSNonNullExpression(e) || t.isParenthesizedExpression(e) || t.isTSTypeAssertion(e)) return isPure(e.expression, rules);
  if (t.isArrayExpression(e)) return e.elements.every((x) => x === null || (t.isSpreadElement(x) ? isPure(x.argument, rules) : isPure(x, rules)));
  if (t.isObjectExpression(e)) {
    return e.properties.every((p) => {
      if (t.isSpreadElement(p)) return isPure(p.argument, rules);
      if (t.isObjectMethod(p)) return !p.computed || isPure(p.key, rules);
      return (!p.computed || isPure(p.key, rules)) && isPure(p.value, rules);
    });
  }
  if (t.isUnaryExpression(e)) return e.operator !== 'delete' && isPure(e.argument, rules);
  if (t.isBinaryExpression(e) || t.isLogicalExpression(e)) return isPure(e.left, rules) && isPure(e.right, rules);
  if (t.isConditionalExpression(e)) return isPure(e.test, rules) && isPure(e.consequent, rules) && isPure(e.alternate, rules);
  if (t.isMemberExpression(e) || t.isOptionalMemberExpression(e)) return isPure(e.object, rules) && (!e.computed || isPure(e.property, rules));
  if (t.isNewExpression(e)) {
    const name = t.isIdentifier(e.callee) ? e.callee.name : t.isMemberExpression(e.callee) && t.isIdentifier(e.callee.object, { name: 'Intl' }) ? 'Intl' : '';
    return PURE_NEW.has(name) || name === 'Intl' ? e.arguments.every((x) => isPure(x, rules)) : false;
  }
  if (t.isCallExpression(e)) {
    const callee = e.callee;
    if (t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.property) && PURE_METHODS.has(callee.property.name) && (t.isStringLiteral(callee.object) || t.isArrayExpression(callee.object))) {
      return isPure(callee.object, rules) && e.arguments.every((x) => isPure(x, rules));
    }
    const name = calleeName(e.callee);
    if (!name) return false;
    if (rules.lazy?.has(name)) return true;
    const root = name.split('.')[0] ?? '';
    const ok = rules.calls.has(name) || PURE_OBJECT.has(name) || (name.includes('.') && PURE_STATIC.has(root));
    return ok && e.arguments.every((x) => isPure(x, rules));
  }
  return false;
}

/** Every identifier-like word in a piece of text. */
export function wordsIn(code: string, into: Set<string> = new Set()): Set<string> {
  for (const m of code.matchAll(/[A-Za-z_$][\w$]*/g)) {
    into.add(m[0]);
    // `$store` reads `store`
    if (m[0].startsWith('$') && m[0].length > 1) into.add(m[0].slice(1));
  }
  return into;
}

/** The code with the text of its string literals taken out (words inside a `${}` of a template stay). */
function withoutStrings(code: string): string {
  let out = '';
  let i = 0;
  while (i < code.length) {
    const c = code[i] ?? '';
    if (c === "'" || c === '"') {
      i++;
      while (i < code.length && code[i] !== c) i += code[i] === '\\' ? 2 : 1;
      i++;
      out += ' ';
    } else if (c === '`') {
      i++;
      while (i < code.length && code[i] !== '`') {
        if (code[i] === '\\') i += 2;
        else if (code[i] === '$' && code[i + 1] === '{') {
          let depth = 1;
          i += 2;
          const start = i;
          while (i < code.length && depth > 0) {
            if (code[i] === '{') depth++;
            else if (code[i] === '}') depth--;
            i++;
          }
          out += ` ${withoutStrings(code.slice(start, i - 1))} `;
        } else i++;
      }
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** The names an expression read in a template reads: parsed when it is an expression, else its words outside strings. */
function codeNames(code: string, into: Set<string>): void {
  try {
    const expr = parseExpression(code, { plugins: ['typescript'] });
    const file = t.file(t.program([t.expressionStatement(expr)]));
    for (const n of readNames(file.program.body)) into.add(n);
  } catch {
    wordsIn(withoutStrings(code), into);
  }
}

/** The text between the braces of every `{ ... }` in a Svelte template, nested braces included. */
function braceContents(markup: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < markup.length; i++) {
    const c = markup[i];
    if (c === '{') {
      if (depth === 0) start = i + 1;
      depth++;
    } else if (c === '}' && depth > 0) {
      depth--;
      if (depth === 0) out.push(markup.slice(start, i));
    }
  }
  return out;
}

const unescape = (s: string): string => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/**
 * The names a template reads: the code inside its expressions, its component tags, and the actions, transitions and
 * refs it names. Class names, text, static attributes and the inside of string literals read nothing.
 */
export function markupNames(markup: string, target: 'vue' | 'svelte'): Set<string> {
  const out = new Set<string>();
  // a component tag: `<Bin`, `<motion.div`
  for (const m of markup.matchAll(/<([A-Z][\w$]*)/g)) out.add(m[1] ?? '');
  for (const m of markup.matchAll(/<([a-z][\w$]*)\./g)) out.add(m[1] ?? '');
  if (target === 'vue') {
    for (const m of markup.matchAll(/\{\{([\s\S]*?)\}\}/g)) codeNames(m[1] ?? '', out);
    // bound attributes and directives (`v-for="row in rows"` too); a static `ref="x"` names a variable
    for (const m of markup.matchAll(/\s(?::[^\s=]+|@[^\s=]+|#[^\s=]+|v-[^\s=]+|ref)="([^"]*)"/g)) codeNames(unescape(m[1] ?? ''), out);
    // a custom directive `v-focus` reads `vFocus`
    for (const m of markup.matchAll(/\sv-([a-z][\w-]*)/g)) out.add(`v${(m[1] ?? '').replace(/(^|-)(\w)/g, (_x, _y, c: string) => c.toUpperCase())}`);
  } else {
    for (const inner of braceContents(markup)) codeNames(inner, out);
    for (const m of markup.matchAll(/\s(?:use|transition|in|out|animate|class|style|bind):([\w$]+)/g)) out.add(m[1] ?? '');
  }
  return out;
}


/** Type-position identifiers that name something rather than read it (Babel's isReferenced does not know TypeScript's). */
function declaresInType(parent: t.Node, key: string | number | null | undefined): boolean {
  if (!parent.type.startsWith('TS')) return false;
  if (key === 'id' || key === 'parameters' || key === 'params' || key === 'parameterName' || key === 'label') return true;
  if (key === 'key' && (parent.type === 'TSPropertySignature' || parent.type === 'TSMethodSignature')) return !('computed' in parent && parent.computed);
  if (key === 'right' && parent.type === 'TSQualifiedName') return true;
  return false;
}

/** Names a block reads or writes: values (a local that shadows a top-level name is not one of them) and types. */
export function readNames(statements: t.Statement[], into: Set<string> = new Set()): Set<string> {
  const file = t.file(t.program(statements.map((s) => t.cloneNode(s, true)), [], 'module'));
  traverse(file, {
    Identifier(path: NodePath<t.Identifier>) {
      const { node, parent, parentPath } = path;
      if (declaresInType(parent, path.key)) return;
      if (!t.isReferenced(node, parent, parentPath?.parent)) return;
      const binding = path.scope.getBinding(node.name);
      if (binding && !binding.scope.path.isProgram()) return;
      into.add(node.name);
    },
    // a name that is only assigned still has its writes, which stay: they count as uses
    AssignmentExpression(path: NodePath<t.AssignmentExpression>) {
      for (const name of Object.keys(t.getBindingIdentifiers(path.node.left))) {
        const binding = path.scope.getBinding(name);
        if (!binding || binding.scope.path.isProgram()) into.add(name);
      }
    },
    JSXIdentifier(path: NodePath<t.JSXIdentifier>) {
      into.add(path.node.name);
    },
  });
  return into;
}

function typeOrFunctionName(s: t.Statement): string | null {
  if (t.isFunctionDeclaration(s) && s.id) return s.id.name;
  if (t.isTSInterfaceDeclaration(s) || t.isTSTypeAliasDeclaration(s)) return s.id.name;
  return null;
}

/**
 * Removes the top-level declarations of the given script blocks that nothing reads, repeating until nothing more goes.
 * Exports are read by definition; so is whatever `fromMarkup` names. A variable goes only when its initializer merely
 * builds a value (`isPure`); a function or a type goes whenever unread.
 */
export function pruneUnused(blocks: t.Statement[][], fromMarkup: ReadonlySet<string>, rules: PurityRules): t.Statement[][] {
  const out = blocks.map((b) => [...b]);
  for (;;) {
    const reads = new Set(fromMarkup);
    for (const block of out) readNames(block, reads);
    let removed = false;
    for (const block of out) {
      for (let i = block.length - 1; i >= 0; i--) {
        const s = block[i];
        if (!s) continue;
        const fn = typeOrFunctionName(s);
        if (fn !== null) {
          if (!reads.has(fn)) {
            block.splice(i, 1);
            removed = true;
          }
          continue;
        }
        if (t.isVariableDeclaration(s)) {
          if (rules.props && trimProps(s, reads, rules.props, block, i)) {
            removed = true;
            continue;
          }
          const keep = s.declarations.filter((d) => !(t.isIdentifier(d.id) && !reads.has(d.id.name) && isPure(d.init, rules)));
          if (keep.length === s.declarations.length) continue;
          removed = true;
          if (keep.length) s.declarations = keep;
          else block.splice(i, 1);
        }
      }
    }
    if (!removed) return out;
  }
}

/** The text of an Angular template with the comments out. */
const withoutComments = (markup: string): string => markup.replace(/<!--[\s\S]*?-->/g, '');

/** The source between the parentheses (or up to the `;`, for `@let`) after the control-flow keyword at `from`. */
function controlFlowHeader(text: string, from: number): string {
  const open = text.indexOf('(', from);
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return text.slice(open + 1, i);
  }
  return '';
}

/**
 * The names an Angular template reads from its class: the code in its bindings, interpolations and control flow. The
 * markup around them, class names, comments and string literals read nothing.
 */
export function angularNames(markup: string): Set<string> {
  const text = withoutComments(markup);
  const out = new Set<string>();
  for (const m of text.matchAll(/\{\{([\s\S]*?)\}\}/g)) codeNames(m[1] ?? '', out);
  for (const m of text.matchAll(/\s(?:\[[^\]\s=]+\]|\([^)\s=]+\)|\[\([^)\s=]+\)\])="([^"]*)"/g)) codeNames(unescape(m[1] ?? ''), out);
  // `*ngTemplateOutlet="row(); context: { on: on() }"`: each part apart
  for (const m of text.matchAll(/\s\*[\w$]+="([^"]*)"/g)) for (const part of unescape(m[1] ?? '').split(';')) codeNames(part.replace(/^\s*[\w$]+:(?!:)/, ''), out);
  for (const m of text.matchAll(/@(?:if|else if|for|switch|case|defer)\b/g)) codeNames(controlFlowHeader(text, m.index + m[0].length), out);
  for (const m of text.matchAll(/@let\s+[\w$]+\s*=([^;]*);/g)) codeNames(m[1] ?? '', out);
  return out;
}

/** Whether the member is class-private (`private`, `protected`, `#x`) and so read only by the class and its template. */
function privateName(m: t.Node): string | null {
  if (t.isClassPrivateProperty(m) || t.isClassPrivateMethod(m)) return null;
  if (!(t.isClassProperty(m) || t.isClassMethod(m)) || m.static || m.computed || !t.isIdentifier(m.key)) return null;
  if (m.accessibility !== 'private' && m.accessibility !== 'protected') return null;
  if (Array.isArray(m.decorators) && m.decorators.length) return null;
  if (t.isClassMethod(m) && m.kind !== 'method') return null;
  if (/^ng[A-Z]/.test(m.key.name)) return null;
  return m.key.name;
}

/**
 * Removes the private and protected members of a component class that neither its own code (`this.x`) nor its template
 * reads, repeating until nothing more goes. A property goes only when its initializer merely builds a value.
 */
export function pruneMembers(members: t.ClassBody['body'], fromTemplate: ReadonlySet<string>, rules: PurityRules): void {
  for (;;) {
    const reads = new Set(fromTemplate);
    for (const m of members) {
      t.traverseFast(m, (n) => {
        if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !n.computed && t.isIdentifier(n.property)) reads.add(n.property.name);
      });
    }
    let removed = false;
    for (let i = members.length - 1; i >= 0; i--) {
      const m = members[i];
      const name = m ? privateName(m) : null;
      if (!m || name === null || reads.has(name)) continue;
      if (t.isClassProperty(m) && !isPure(m.value, rules)) continue;
      members.splice(i, 1);
      removed = true;
    }
    if (!removed) return;
  }
}

/** The props call a declaration initializes from (`defineProps<P>()`, `withDefaults(defineProps<P>(), {})`, `$props()`), if it is one. */
function propsCall(init: t.Expression | null | undefined, calls: ReadonlySet<string>): t.CallExpression | null {
  if (!init || !t.isCallExpression(init) || !t.isIdentifier(init.callee)) return null;
  if (calls.has(init.callee.name) && init.callee.name !== 'withDefaults') return init;
  const first = init.arguments[0];
  return init.callee.name === 'withDefaults' && first && t.isExpression(first) ? propsCall(first, calls) : null;
}

/** Takes the props nothing reads out of a props declaration; returns whether anything changed. */
function trimProps(decl: t.VariableDeclaration, reads: ReadonlySet<string>, props: NonNullable<PurityRules['props']>, block: t.Statement[], index: number): boolean {
  const d = decl.declarations.length === 1 ? decl.declarations[0] : undefined;
  const call = d && propsCall(d.init, props.calls);
  if (!d || !call) return false;
  const bare = (): void => {
    if (props.whenUnread === 'call' && d.init) {
      block.splice(index, 1, t.expressionStatement(d.init));
      return;
    }
    const empty = t.objectPattern([]);
    const typed = t.isIdentifier(d.id) || t.isObjectPattern(d.id) ? d.id.typeAnnotation : null;
    if (typed) empty.typeAnnotation = typed;
    d.id = empty;
  };
  if (t.isIdentifier(d.id)) {
    if (reads.has(d.id.name)) return false;
    bare();
    return true;
  }
  if (!t.isObjectPattern(d.id) || d.id.properties.some((p) => t.isRestElement(p))) return false;
  const named = (p: t.ObjectProperty | t.RestElement): string | null => {
    if (!t.isObjectProperty(p)) return null;
    const v = t.isAssignmentPattern(p.value) ? p.value.left : p.value;
    return t.isIdentifier(v) ? v.name : null;
  };
  const declaring = (p: t.ObjectProperty | t.RestElement): boolean =>
    t.isObjectProperty(p) && t.isAssignmentPattern(p.value) && t.isCallExpression(p.value.right) && t.isIdentifier(p.value.right.callee) && !!props.declares?.has(p.value.right.callee.name);
  const kept = d.id.properties.filter((p) => {
    const name = named(p);
    return name === null || reads.has(name) || declaring(p);
  });
  if (kept.length === d.id.properties.length) return false;
  if (kept.length) d.id.properties = kept;
  else bare();
  return true;
}
