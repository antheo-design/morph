import generateModule from '@babel/generator';
import * as t from '@babel/types';
import { asMarkup } from './names.js';
import { layoutText, withLayout } from './layout.js';
import { copy } from './rename.js';
import type { FormAttr, FormComponent, FormEvent, FormHook, FormImport, FormMotion, FormNode, FormStep, FormUnit, Unread } from './types.js';
import { walkCode } from './walk.js';

/**
 * A form as text: for tests, for looking at what a reader saw, and for the code inside a .morph file. Exact: nothing in the
 * form is left out but places, so two forms with the same text are the same form.
 *
 * Code is printed as TypeScript in the form's own vocabulary. Views are JSX with a few tags of our own, so any JSX parser
 * can read them back (parse.ts does): `<$when>`, `<$each>`, `<$slot>`, `<$pick>`; events are `on:click={…}`, animation
 * props `motion:animate={…}`, and the text a page shows is always in quotes (`{"Save "}`), so no whitespace rule applies to
 * it. A name JSX cannot write, or would read as something else, stands in quotes (`{...$attr("a.b", x)}`).
 */
const generate = generateModule.default;
const INDENT = '  ';
/** stands for a line break inside a tagged template, which indenting would change; put back at the very end */
const RAW_BREAK = '\uE000';

/** One expression, statement or type. */
export function codeText(node: t.Node): string {
  return finish(code(node));
}

/** A view, or some nodes of one. */
export function viewText(nodes: FormNode | FormNode[]): string {
  return finish(plain.nodes(Array.isArray(nodes) ? nodes : [nodes]).join('\n'));
}

/** The same two for a file that is kept: with comments, the empty lines between statements, and line breaks in templates. */
export const writtenCode = (node: t.Node): string => finish(written.code(node));
export const writtenView = (node: FormNode): string => finish(written.node(node));

export function stepText(step: FormStep): string {
  return finish(stepLine(step));
}

export function componentText(c: FormComponent): string {
  return finish(component(c));
}

export function unitText(unit: FormUnit): string {
  const parts: string[] = [`file ${unit.file} (${unit.source}, reads ${unit.reads})`];
  if (unit.imports.length) parts.push(unit.imports.map(importText).join('\n'));
  if (unit.types.length) parts.push(unit.types.map(code).join('\n'));
  if (unit.module.length) parts.push(unit.module.map(code).join('\n'));
  for (const c of unit.contexts) parts.push(`context ${c.name}${c.type ? `: ${code(c.type)}` : ''}${c.fallback ? ` = ${code(c.fallback)}` : ''}${flags(c.exported && 'exported')}`);
  for (const s of unit.styles) parts.push(`style${flags(s.scoped && 'scoped')}\n${indent(s.css)}`);
  for (const h of unit.hooks) parts.push(hook(h));
  for (const c of unit.components) parts.push(component(c));
  const notes = (word: string, list: Unread[]): string[] => list.map((u) => `${word} ${u.code} at ${u.at.line}:${u.at.column + 1}: ${u.message}`);
  if (unit.unread.length || unit.trusted?.length) parts.push([...notes('unread', unit.unread), ...notes('trusted', unit.trusted ?? [])].join('\n'));
  return `${finish(parts.join('\n\n'))}\n`;
}

function importText(i: FormImport): string {
  const from = JSON.stringify(i.from);
  if (i.imported === '') return `import ${from}`;
  const name = i.imported === 'default' ? i.local : i.imported === '*' ? `* as ${i.local}` : `{ ${i.imported === i.local ? i.local : `${i.imported} as ${i.local}`} }`;
  return `import ${i.typeOnly ? 'type ' : ''}${name} from ${from}`;
}

const finish = (text: string): string => text.replaceAll(RAW_BREAK, '\n');
const indent = (text: string): string => text.replace(/^(?=.)/gm, INDENT);
const flags = (...words: (string | false | null | undefined)[]): string => {
  const said = words.filter(Boolean);
  return said.length ? ` (${said.join(', ')})` : '';
};

/** Names of attributes that mean something else in the text of a view. */
const TAKEN = /^(?:on:|motion:|motion$|ref$)/;
/** What JSX can write as the name of an attribute, with or without a space in front. */
const PLAIN_NAME = /^[A-Za-z_$][\w$-]*(?::[A-Za-z_$][\w$-]*)?$/;
const PLAIN_EVENT = /^[A-Za-z_$][\w$-]*$/;
/** By JSX's rule a name in lower case, or with a hyphen or a colon in it, is a tag. */
export const isTag = (name: string): boolean => /^[a-z][\w-]*(?::[A-Za-z][\w-]*)?$/.test(name) || /^[A-Za-z][\w]*-[\w-]*$/.test(name);
const isPath = (name: string): boolean => /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(name) && !isTag(name) && !name.startsWith('$');

/** Prints code and views. `asWritten` keeps what the form has no word for: comments, empty lines, line breaks in templates. */
class Printer {
  constructor(private readonly asWritten: boolean) {}

  code(node: t.Node): string {
    // Babel prints a list of type parameters only behind what it belongs to
    if (t.isTSTypeParameterDeclaration(node)) return `<${node.params.map((p) => this.code(p)).join(', ')}>`;
    const markups: string[] = [];
    const tagged = new Set<t.Node>();
    const own = this.asWritten ? withLayout(copy(node)) : copy(node);
    const printable = walkCode(own, {
      enter: (n, place) => {
        const nodes = asMarkup(n);
        if (nodes) {
          place.replace(t.identifier(`$markup_${markups.length}_`));
          markups.push(`$markup(${this.argument(nodes)})`);
        } else if (t.isTaggedTemplateExpression(n)) n.quasi.quasis.forEach((q) => tagged.add(q));
        else if (t.isTemplateElement(n)) {
          // an escape stays as it is, but a backslash before a line break stands for nothing
          const raw =
            this.asWritten || tagged.has(n)
              ? n.value.raw.replace(/\r\n|\r|\n/g, RAW_BREAK)
              : n.value.raw.replace(/\\(\r\n|[^])|\r\n|\r|\n/g, (all, escaped: string | undefined) => (escaped === undefined ? '\\n' : /[\r\n]/.test(escaped) ? '' : all));
          n.value = { ...n.value, raw };
        }
      },
    });
    const text = generate(printable, { comments: this.asWritten, jsescOption: { minimal: true } }).code;
    return `${this.asWritten ? layoutText(text) : text}${this.patternType(printable)}`.replace(/\$markup_(\d+)_/g, (all, i: string) => markups[Number(i)] ?? all);
  }

  /** The type of a parameter or pattern that stands alone, which Babel only prints as a part of its function. */
  private patternType(node: t.Node): string {
    if (!t.isIdentifier(node) && !t.isObjectPattern(node) && !t.isArrayPattern(node) && !t.isRestElement(node)) return '';
    const type = t.isTSTypeAnnotation(node.typeAnnotation) ? `: ${this.code(node.typeAnnotation.typeAnnotation)}` : '';
    return `${'optional' in node && node.optional ? '?' : ''}${type}`;
  }

  /** A list of nodes as one JSX value: the node itself when there is one that JSX can hold there, a fragment around them if not. */
  private argument(nodes: FormNode[]): string {
    const only = nodes.length === 1 ? nodes[0] : undefined;
    if (only && only.kind !== 'text' && only.kind !== 'value') return this.node(only);
    return nodes.length ? `<>\n${indent(this.nodes(nodes).join('\n'))}\n</>` : '<></>';
  }

  /** JSX reads entities and line breaks in a quoted attribute its own way, so only a plain string is written as one. */
  private attribute(name: string, value: t.Expression | true): string {
    if (name === '...') return `{...${value === true ? 'true' : this.code(value)}}`;
    if (!PLAIN_NAME.test(name) || TAKEN.test(name)) return `{...$attr(${JSON.stringify(name)}${value === true ? '' : `, ${this.code(value)}`})}`;
    return this.named(name, value);
  }

  private named(name: string, value: t.Expression | true): string {
    if (value === true) return name;
    if (t.isStringLiteral(value) && !/["&\\\r\n]/.test(value.value)) return `${name}="${value.value}"`;
    return `${name}={${this.code(value)}}`;
  }

  private motionProp(name: string, value: t.Expression): string {
    return PLAIN_EVENT.test(name) ? this.named(`motion:${name}`, value) : `{...$motion(${JSON.stringify(name)}, ${this.code(value)})}`;
  }

  private event(e: FormEvent): string {
    const more = [e.capture && 'capture: true', e.passive && 'passive: true', e.first.length && `first: ${JSON.stringify(e.first)}`].filter(Boolean);
    const options = more.length ? `, { ${more.join(', ')} }` : '';
    if (!PLAIN_EVENT.test(e.name)) return `{...$on(${JSON.stringify(e.name)}, ${this.code(e.handler)}${options})}`;
    return `on:${e.name}={${options ? `$event(${this.code(e.handler)}${options})` : this.code(e.handler)}}`;
  }

  /** Attributes, events and animation props in the order they are written, which `after` keeps (types.ts). */
  private given(attrs: FormAttr[], events: FormEvent[], motion: FormMotion | null | undefined, ref: t.Expression | null): string[] {
    const out = attrs.map((a, i) => ({ place: i, text: this.attribute(a.name, a.value) }));
    const place = (after: number | undefined): number => (after === undefined ? attrs.length : after - 0.5);
    for (const p of motion?.props ?? []) out.push({ place: place(p.after), text: this.motionProp(p.name, p.value) });
    for (const e of events) out.push({ place: place(e.after), text: this.event(e) });
    const ordered = out.sort((a, b) => a.place - b.place).map((o) => o.text);
    return [...(motion && motion.props.length === 0 ? ['motion'] : []), ...(ref ? [`ref={${this.code(ref)}}`] : []), ...ordered];
  }

  nodes(nodes: FormNode[]): string[] {
    return nodes.map((n) => this.node(n));
  }

  node(node: FormNode): string {
    switch (node.kind) {
      case 'element': {
        const given = this.given(node.attrs, node.events, node.motion, node.ref);
        return isTag(node.tag) ? tag(node.tag, given, this.nodes(node.children)) : tag('$element', [`tag=${JSON.stringify(node.tag)}`, ...given], this.nodes(node.children));
      }
      case 'component': {
        const given = this.given(node.props, node.events, node.motion, node.ref);
        const slots = node.slots.flatMap((s) =>
          s.name === 'children' && !s.args.length && !s.called && s.after === undefined && s.children.length
            ? this.nodes(s.children)
            : [tag('$give', [`name=${JSON.stringify(s.name)}`, ...(s.args.length ? [`args={${JSON.stringify(s.args)}}`] : []), ...(s.called ? ['called'] : []), ...(s.after === undefined ? [] : [`after={${s.after}}`])], this.nodes(s.children))],
        );
        if (node.picks) return tag('$pick', [`name=${JSON.stringify(node.name)}`, `is={${this.code(node.picks)}}`, ...given], slots);
        return isPath(node.name) ? tag(node.name, given, slots) : tag('$component', [`name=${JSON.stringify(node.name)}`, ...given], slots);
      }
      case 'text':
        return `{${JSON.stringify(node.value)}}`;
      case 'value':
        return t.isStringLiteral(node.expr) ? `{$value(${this.code(node.expr)})}` : `{${this.code(node.expr)}}`;
      case 'when':
        return tag(
          '$when',
          [],
          node.branches.map((b) => (b.test ? tag('$case', [`test={${this.code(b.test)}}`], this.nodes(b.children)) : tag('$else', [], this.nodes(b.children)))),
        );
      case 'each': {
        const params = [node.item ? this.code(node.item) : node.index ? '$none' : '', node.index].filter(Boolean).join(', ');
        const locals = node.locals.length ? `{\n${indent(this.lines(node.locals))}\n}` : '{}';
        return tag('$each', [`list={${this.code(node.list)}}`, `item={(${params}) => ${locals}}`, ...(node.key ? [`key={${this.code(node.key)}}`] : [])], this.nodes(node.children));
      }
      case 'slot':
        return tag('$slot', [`name=${JSON.stringify(node.name)}`, ...(node.args.length ? [`args={[${node.args.map((a) => this.code(a)).join(', ')}]}`] : []), ...(node.called ? ['called'] : [])], this.nodes(node.fallback));
      case 'group':
        return tag('$group', node.locals?.length ? [`locals={() => {\n${indent(this.lines(node.locals))}\n}}`] : [], this.nodes(node.children));
      case 'keyed':
        return tag('$keyed', [`key={${this.code(node.key)}}`], this.nodes(node.children));
      case 'presence':
        return tag('$presence', this.given(node.attrs, [], null, null), this.nodes(node.children));
      case 'portal':
        return tag('$portal', node.to ? [`to={${this.code(node.to)}}`] : [], this.nodes(node.children));
      case 'html':
        return tag('$html', [`value={${this.code(node.value)}}`], []);
    }
  }

  private lines(nodes: t.Node[]): string {
    return nodes.map((n) => this.code(n)).join('\n');
  }
}

function tag(name: string, given: string[], children: string[]): string {
  const line = [name, ...given].join(' ');
  const long = line.length > 110 || given.some((g) => g.includes('\n'));
  const open = long ? `<${name}\n${indent(given.join('\n'))}\n` : `<${line}`;
  if (!children.length) return `${open}${long ? '' : ' '}/>`;
  return `${open}>\n${indent(children.join('\n'))}\n</${name}>`;
}

const plain = new Printer(false);
const written = new Printer(true);
const code = (node: t.Node): string => plain.code(node);

const typed = (name: string, type: t.TSType | null | undefined): string => (type ? `${name}: ${code(type)}` : name);
const depsText = (deps: t.Expression[] | string): string => (typeof deps === 'string' ? deps : `[${deps.map(code).join(', ')}]`);

function stepLine(step: FormStep): string {
  const extra = [
    'deps' in step && step.deps !== undefined && step.kind !== 'effect' ? `deps ${depsText(step.deps)}` : '',
    'given' in step && step.given ? `given ${code(step.given)}` : '',
  ].filter(Boolean);
  const more = extra.length ? `  // ${extra.join('; ')}` : '';
  switch (step.kind) {
    case 'cell':
      return `cell ${typed(step.name, step.type)}${step.init ? ` ${step.lazy ? 'lazy ' : ''}= ${code(step.init)}` : ''}`;
    case 'reducer':
      return `reducer ${step.name}, ${step.dispatch} = ${code(step.init)}\n${indent(`by ${code(step.reduce)}`)}`;
    case 'derived':
      return `derived ${step.memo ? 'memo ' : ''}${typed(step.name, step.type)} = ${code(step.value)}${more}`;
    case 'taken':
      return `taken ${code(step.pattern)} = ${code(step.value)}${more}`;
    case 'element':
      return `element ${typed(step.name, step.type)}`;
    case 'box':
      return `box ${typed(step.name, step.type)}${step.init ? ` = ${code(step.init)}` : ''}`;
    case 'function':
      return `function ${step.name} = ${code(step.node)}${more}`;
    case 'effect':
      return `effect ${step.when} ${depsText(step.deps)} ${code(step.body)}${more}`;
    case 'id':
      return `id ${step.name}`;
    case 'context':
      return `context ${step.name} = ${step.context}`;
    case 'provide':
      return `provide ${step.context} = ${code(step.value)}${more}`;
    case 'hook':
      return `hook ${step.pattern ? `${code(step.pattern)} = ` : ''}${code(step.call)}`;
    case 'expose':
      return `expose ${code(step.members)}${more}`;
    case 'run':
      return `run {\n${indent(step.statements.map(code).join('\n'))}\n}`;
  }
}

function namesText(names: FormComponent['names']): string {
  return `names ${[...names].map(([name, kind]) => `${name}:${kind}`).join(' ')}`;
}

function component(c: FormComponent): string {
  const lines = [`component ${c.name}${flags(c.exported && 'exported', c.isDefault && (c.defaultOnly ? 'only as the default' : 'default'), c.exportedAs && `as ${c.exportedAs}`)}`];
  if (c.typeParams) lines.push(indent(`types <${c.typeParams.params.map(code).join(', ')}>`));
  if (c.propsType) lines.push(indent(`of ${code(c.propsType)}`));
  for (const p of c.props) {
    const markup = p.markup && `markup${p.args ? ` of ${p.args.join(', ') || 'nothing'}` : ''}`;
    lines.push(indent(`prop ${typed(`${p.name}${p.optional ? '?' : ''}`, p.type)}${p.fallback ? ` = ${code(p.fallback)}` : ''}${flags(markup)}`));
  }
  if (c.rest || c.attributesOf) lines.push(indent(`rest ${c.rest ?? 'not used'}${c.attributesOf ? `, attributes of ${c.attributesOf}` : ''}`));
  if (c.fallthrough) lines.push(indent('undeclared attributes go to the root'));
  if (c.forwards) lines.push(indent(`forwards ${typed(c.forwards, c.refType)}`));
  if (c.names.size) lines.push(indent(namesText(c.names)));
  for (const s of c.steps) lines.push(indent(stepLine(s)));
  lines.push(indent(`view\n${indent(plain.node(c.view))}`));
  return lines.join('\n');
}

function hook(h: FormHook): string {
  const types = h.typeParams ? `<${h.typeParams.params.map(code).join(', ')}>` : '';
  const lines = [`hook ${h.name}${types}(${h.params.map(code).join(', ')})${h.returnType ? `: ${code(h.returnType)}` : ''}${flags(h.exported && 'exported', h.exportedAs && `as ${h.exportedAs}`)}`];
  if (h.names.size) lines.push(indent(namesText(h.names)));
  for (const s of h.steps) lines.push(indent(stepLine(s)));
  if (h.returns) lines.push(indent(`returns ${code(h.returns)}`));
  return lines.join('\n');
}
