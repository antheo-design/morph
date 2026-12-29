import * as t from '@babel/types';
import { isVoidFunction } from '../../form/live/types.js';
import type { ElementNode, TemplateChildNode } from '@vue/compiler-dom';
import { unwrap } from '../../form/scope.js';
import type { Composables } from './composables.js';
import { declaredProps, fromRuntime } from './macros.js';
import type { OpenTypes } from './open-props.js';
import { parseVueFile } from './parse.js';
import { camelize } from './names.js';
import { exposedBy, exposedInSetup, exposedOption, type Exposed } from './reach.js';
import { Report } from './report.js';
import { parts, Shapes, type Shape } from '../../form/live/shapes.js';
import { isCall, isMember, keyOf, memberKey } from '../../form/live/tree.js';
import type { ChildFacts } from './view.js';
import { VueNames } from './vue-names.js';

const known = new WeakMap<Composables, Map<string, ChildFacts | null>>();

/** What another `.vue` file of the conversion takes, looked at without reading it whole. */
export function childFacts(file: string, composables: Composables): ChildFacts | null {
  const all = known.get(composables) ?? new Map<string, ChildFacts | null>();
  known.set(composables, all);
  const before = all.get(file);
  if (before !== undefined) return before;
  const facts = look(file, composables);
  all.set(file, facts);
  return facts;
}

function look(file: string, composables: Composables): ChildFacts | null {
  const code = composables.files.text(file);
  if (code === undefined) return null;
  // messages about that file belong to its own reading
  const report = new Report(file);
  const { descriptor, script, setup } = parseVueFile(code, report);
  const open: OpenTypes = { props: [], events: [], read: new Set() };
  const context = { file, files: composables.files, shapes: new Shapes(composables.files, file), report, open };
  const props = new Map<string, { boolean: boolean; textIsOn: boolean; ignores: boolean }>();
  const add = (found: ReturnType<typeof declaredProps>): void => found.forEach((p, name) => props.set(name, { boolean: p.boolean, textIsOn: p.boolean && textIsOn(p.shape), ignores: isVoidFunction(p.type) }));
  let exposed: Exposed | null = null;
  const names = new VueNames([...script, ...(setup ?? [])], true, composables.notImported(file));
  for (const s of setup ?? []) {
    t.traverseFast(s, (n) => {
      const name = t.isCallExpression(n) ? names.of(n.callee) : null;
      if (!t.isCallExpression(n)) return;
      if (name === 'defineProps') add(declaredProps(n, context));
      if (name === 'defineExpose') exposed = exposedBy(n.arguments[0], exposed);
      if (name === 'defineModel') {
        const [first] = n.arguments;
        const boolean = t.isTSBooleanKeyword(((n.typeParameters as t.TSTypeParameterInstantiation | null | undefined) ?? null)?.params[0]);
        props.set(t.isStringLiteral(first) ? camelize(first.value) : 'modelValue', { boolean, textIsOn: boolean, ignores: false });
      }
    });
  }
  const options = script.find((s): s is t.ExportDefaultDeclaration => t.isExportDefaultDeclaration(s));
  if (options && !setup) {
    const d = unwrap(options.declaration);
    const object = t.isCallExpression(d) ? unwrap(d.arguments[0] as t.Expression) : d;
    if (t.isObjectExpression(object)) {
      const option = object.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && keyOf(p) === 'expose');
      exposed = option ? exposedOption(option.value) : exposedInSetup(object);
    }
    const given = t.isObjectExpression(object) ? object.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && keyOf(p) === 'props') : null;
    if (given && t.isExpression(given.value)) add(fromRuntime(given.value, context));
  }
  return { props, open: open.props.length > 0, exposed, slots: slotsOf(descriptor.template?.ast?.children ?? [], [...script, ...(setup ?? [])], names) };
}

/** The slots a component shows, and whether it gives values to each: in its template, or by calling one in its script. */
export function slotsOf(nodes: TemplateChildNode[], script: t.Node[], names: VueNames): Map<string, boolean> {
  const out = new Map<string, boolean>();
  const add = (slot: string, values: boolean): void => void out.set(slot, (out.get(slot) ?? false) || values);
  const visit = (inner: TemplateChildNode[]): void => {
    for (const n of inner) {
      if (n.type !== 1) continue;
      const element = n as ElementNode;
      if (element.tag === 'slot') {
        const name = element.props.find((p) => (p.type === 6 ? p.name === 'name' : isBoundTo(p, 'name')));
        const values = element.props.some((p) => p !== name && !isBoundTo(p, 'key') && (p.type === 6 ? p.name !== 'key' : p.name === 'bind'));
        if (!name || name.type === 6) add(name?.type === 6 ? (name.value?.content ?? 'default') : 'default', values);
        // `:name="wide ? 'row' : 'cell'"`
        else if (name.exp && 'content' in name.exp) for (const [, one, two] of name.exp.content.matchAll(/'([^']*)'|"([^"]*)"/g)) add((one ?? two)!, values);
      }
      visit(element.children);
    }
  };
  visit(nodes);
  const all = new Set(['slots', '$slots']);
  const calls: [string, boolean][] = [];
  for (const x of script) {
    t.traverseFast(x, (n) => {
      if (t.isVariableDeclarator(n) && t.isIdentifier(n.id) && t.isCallExpression(n.init) && names.of(n.init.callee) === 'useSlots') all.add(n.id.name);
      if (!isCall(n)) return;
      const callee = unwrap(n.callee as t.Expression);
      const slot = isMember(callee) ? memberKey(callee) : null;
      const object = isMember(callee) ? unwrap(callee.object) : null;
      const from = t.isIdentifier(object) ? object.name : isMember(object) ? memberKey(object) : null;
      if (slot !== null && from !== null && all.has(from)) calls.push([slot, n.arguments.length > 0]);
    });
  }
  for (const [slot, values] of calls) add(slot, values);
  return out;
}

function isBoundTo(p: ElementNode['props'][number], name: string): boolean {
  return p.type === 7 && p.name === 'bind' && p.arg !== undefined && 'content' in p.arg && p.arg.content === name;
}

/** `[String, Boolean]` takes an empty text as it is; with the boolean first, or no text at all, it is `true`. */
function textIsOn(shape: Shape): boolean {
  const kinds = parts(shape).map((p) => p.is);
  return !kinds.includes('string') || kinds.indexOf('boolean') < kinds.indexOf('string');
}
