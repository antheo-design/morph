import * as t from '@babel/types';
import { asMarkup } from '../../form/names.js';
import type { FormAttr, FormComponent, FormNode, FormUnit } from '../../form/types.js';
import { walkUnit } from '../../form/walk.js';
import { LABELLED, NAMED } from './page.js';

/**
 * `const picture = <Icon size={16} />`, `cells.push(<i key={x} />)`: markup that code holds is a plain object to React, with
 * the element's name and what it is given. Both sides of a phone's proof are React, so once both are reduced to what they
 * share, such markup is written as that object, and the rest of the comparison follows it like any other value. Markup
 * with something in it that is more than a value (a ref, Motion's props) stays as it is, which nothing follows.
 */
export function asObjects(unit: FormUnit): void {
  walkUnit(unit, {
    leave(n, place) {
      const nodes = asMarkup(n);
      const made = nodes && listOf(nodes);
      if (made) place.replace({ ...made, loc: n.loc });
    },
  });
}

/** The markup at the top of a file, as a component that is reduced like the others, and the way back. */
export function withModule(unit: FormUnit, reduce: (u: FormUnit) => FormUnit): FormUnit {
  const at = { file: unit.file, line: 0, column: 0, endLine: 0, endColumn: 0 };
  const top: FormComponent = { name: TOP, exported: false, isDefault: false, props: [], rest: null, attributesOf: null, typeParams: null, forwards: null, names: new Map(), steps: [{ kind: 'run', statements: unit.module, at }], view: { kind: 'group', children: [], at }, at };
  const made = reduce({ ...unit, components: [...unit.components, top] });
  const step = made.components.at(-1)!.steps.find((s) => s.kind === 'run');
  return { ...made, components: made.components.slice(0, -1), module: step?.kind === 'run' ? step.statements : unit.module };
}

const TOP = '$module';

/** No code can write this name, so no object of the file is taken for markup. */
const HELD = '$markup';
type Row = [name: string, value: t.Expression];
const record = (rows: readonly Row[]): t.ObjectExpression => t.objectExpression(rows.map(([name, value]) => t.objectProperty(t.stringLiteral(name), value)));

/** Null when one of the nodes says something an object cannot. */
function listOf(nodes: readonly FormNode[]): t.Expression | null {
  const made: t.Expression[] = [];
  for (const n of joined(nodes)) {
    const one = objectOf(n);
    if (!one) return null;
    made.push(one);
  }
  return record([[HELD, t.arrayExpression(made)]]);
}

/** Words beside each other are one text, however they were written, and a group without names of its own is its content. */
function joined(nodes: readonly FormNode[]): FormNode[] {
  const made: FormNode[] = [];
  for (const n of nodes.flatMap((x) => (x.kind === 'group' && !x.locals?.length ? joined(x.children) : [x]))) {
    const last = made.at(-1);
    if (n.kind === 'text' && last?.kind === 'text') made[made.length - 1] = { ...last, value: last.value + n.value };
    else made.push(n);
  }
  return made;
}

function objectOf(n: FormNode): t.Expression | null {
  switch (n.kind) {
    case 'text':
      return t.stringLiteral(n.value);
    case 'value':
      return n.expr;
    case 'when': {
      let made: t.Expression = t.nullLiteral();
      for (const b of [...n.branches].reverse()) {
        const shown = listOf(b.children);
        if (!shown) return null;
        made = b.test ? t.conditionalExpression(b.test, shown, made) : shown;
      }
      return made;
    }
    case 'element': {
      if (n.ref || n.motion || n.events.some((e) => e.capture || e.passive || e.first.length)) return null;
      const attrs = rowsOf(n.attrs);
      const children = listOf(n.children);
      return attrs && children && record([['tag', t.stringLiteral(n.tag)], ['attrs', record(attrs)], ['events', record(sorted(n.events.map((e): Row => [e.name, e.handler])))], ['children', children]]);
    }
    case 'component': {
      if (n.ref || n.motion || n.picks || n.slots.some((s) => s.args.length || s.called)) return null;
      const props = rowsOf(n.props);
      const slots: Row[] = [];
      for (const s of n.slots) {
        const shown = listOf(s.children);
        if (!shown) return null;
        slots.push([s.name, shown]);
      }
      const [first, ...members] = n.name.split('.');
      const name = members.reduce<t.Expression>((of, m) => t.memberExpression(of, t.identifier(m)), t.identifier(first!));
      return props && record([['component', name], ['props', record(props)], ['events', record(sorted(n.events.map((e): Row => [e.name, e.handler])))], ['slots', record(sorted(slots))]]);
    }
    case 'keyed': {
      const children = listOf(n.children);
      return children && record([['key', n.key], ['children', children]]);
    }
    case 'each': {
      const children = n.locals.length || !n.item ? null : listOf(n.children);
      if (!children) return null;
      const each = t.arrowFunctionExpression([n.item as t.Identifier, ...(n.index ? [t.identifier(n.index)] : [])], n.key ? record([['key', n.key], ['children', children]]) : children);
      return t.callExpression(t.memberExpression(n.list, t.identifier('map')), [each]);
    }
    default:
      return null;
  }
}

/** Attributes in one order. A spread is written over by what comes after it, so a list with one has no other order. */
function rowsOf(attrs: readonly FormAttr[]): Row[] | null {
  // whether a field has a name from a label is asked where it is shown
  if (attrs.some((a) => a.name === '...' || a.name === LABELLED)) return null;
  return sorted(attrs.filter((a) => a.name !== NAMED).map((a): Row => [a.name, a.value === true ? t.booleanLiteral(true) : a.value]));
}

/** By name; of two with one name the later one counts, as in an object. */
const sorted = (rows: readonly Row[]): Row[] => [...new Map(rows)].sort(([a], [b]) => (a < b ? -1 : 1));
