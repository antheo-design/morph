import * as t from '@babel/types';
import { neutral } from '../../form/calls.js';
import { LiveCode, placeIn, type Names, type Rewriting } from '../../form/live/code.js';
import { boxOf, type Meaning } from '../../form/live/meaning.js';
import type { Shapes } from '../../form/live/shapes.js';
import { called, id, isCall, isFunc, isMember, keyOf, member, memberKey, propertyName, standsAt } from '../../form/live/tree.js';
import { markupValue } from '../../form/names.js';
import { copy, freshName } from '../../form/rename.js';
import { inScope, unwrap, type Scope } from '../../form/scope.js';
import type { FormNode } from '../../form/types.js';
import type { Place as Spot } from '../../form/walk.js';
import { camelize, componentProp, eventProp, hyphenate, slotProp } from './names.js';
import type { OwnHelpers } from './own-uses.js';
import type { Report } from './report.js';

export { placeIn, type Names, type Rewriting, type World } from '../../form/live/code.js';

/** Stands for Vue's `onWatcherCleanup` until the watcher around it takes the cleanup as its result (effects.ts). */
export const ON_CLEANUP = '$onCleanup';

/** Names JavaScript itself gives a template; any other name there belongs to the component. */
export const TEMPLATE_GLOBALS: ReadonlySet<string> = new Set(
  ('Infinity undefined NaN isFinite isNaN parseFloat parseInt decodeURI decodeURIComponent encodeURI encodeURIComponent Math Number ' +
    'Date Array Object Boolean String RegExp Map Set JSON Intl BigInt console Error Symbol').split(' '),
);

/**
 * Rewrites code written for Vue into the form's vocabulary: `count.value` is `count`, `open.value = false` is
 * `$write(open, false)`, `emit('change', x)` is `onChange?.(x)`. What other frameworks have too is in LiveCode.
 */
export class Code extends LiveCode {
  /** the props that sending an event calls, with the first place of each */
  readonly sent = new Map<string, t.Node>();
  /** the prop a slot is, which gives way to a prop of the same name */
  slotName: (slot: string) => string = slotProp;

  /** Reads a call that makes a node (`h('li', …)`) into markup; only a component has a view for it to stand in. */
  draw: ((node: t.CallExpression | t.OptionalCallExpression, args: t.Expression[], isLocal: boolean) => FormNode[] | null) | null = null;

  /** the props the declared events call, by the event's name */
  readonly events = new Map<string, string>();

  constructor(
    names: Names,
    protected override readonly report: Report,
    shapes: Shapes,
    private readonly own: OwnHelpers | null = null,
  ) {
    super(names, report, shapes);
  }

  protected override special(node: t.Node, place: Spot, unused: boolean, how: Rewriting): t.Node | null {
    const { scope } = place;
    if (t.isJSXElement(node) || t.isJSXFragment(node)) {
      this.report.loseAll('vue-jsx', 'This is written in the JSX of a Vue plugin, whose rules this reader does not know.', node);
      return id('undefined', node);
    }
    if (t.isAssignmentExpression(node)) return this.refReplaced(node, scope, how);
    if (t.isBinaryExpression(node)) return this.slotKind(node, scope, how);
    if (isCall(node)) return this.vueCall(node, scope, unused, how);
    if (isMember(node)) return this.vueMember(node, scope, how);
    if (t.isVariableDeclarator(node) && node.init && t.isObjectPattern(node.id) && this.meaning(node.init, how, scope)?.is === 'attrs') {
      // `const { class: own, ...rest } = attrs`: each by the name it has in the form
      for (const p of node.id.properties) {
        const key = t.isObjectProperty(p) ? keyOf(p) : null;
        if (!t.isObjectProperty(p) || key === null || attrName(key) === key) continue;
        this.report.leftOut(p.key);
        p.key = propertyName(attrName(key));
        p.shorthand = false;
      }
    }
    return null;
  }

  protected override unknown(node: t.Identifier, how: Rewriting): void {
    if (how.world === 'template' && !TEMPLATE_GLOBALS.has(node.name)) this.report.lose('vue-unknown-name', `The template reads ${node.name}, which the component does not declare here.`, node);
  }

  protected override valueOf(m: Meaning, at: t.Node): t.Expression | null {
    return m.is === 'emit' ? this.emitter(at) : this.read(m, at);
  }

  protected override restKey(key: string): string {
    return attrName(key);
  }

  protected override slotProp(slot: string): string {
    return this.slotName(slot);
  }

  protected override refusal(m: Meaning, name: string): [string, string] | null {
    switch (m.is) {
      case 'ref':
        return ['vue-ref-as-value', `The ref ${name} is used here as an object, without .value; the form has values only.`];
      case 'slots':
        return ['vue-slots-object', 'The slots are handed on as one object; the form has each slot by name.'];
      case 'getter':
        return ['vue-getter-value', `The function ${name} is handed on here; in the form it is the value it gives.`];
      case 'emit':
        return ['vue-emit-value', 'emit itself is handed on here, so which events the component sends cannot be told.'];
      case 'api':
        return ['vue-api', `The Vue reader has no reading for ${name} used this way.`];
      default:
        return super.refusal(m, name);
    }
  }

  private refReplaced(node: t.AssignmentExpression, scope: Scope, how: Rewriting): null {
    const left = unwrap(node.left);
    if (t.isIdentifier(left) && this.meaning(left, how, scope)?.is === 'ref') {
      this.report.loseAll('vue-ref-replaced', `The variable ${left.name} is given another ref here; the form has one cell for it.`, node);
    }
    return null;
  }

  private vueMember(node: t.MemberExpression | t.OptionalMemberExpression, scope: Scope, how: Rewriting): null {
    const object = this.meaning(node.object, how, scope);
    if (object?.is === 'place') {
      if (memberKey(node) === 'value' && object.cell.vague !== undefined) {
        this.report.loseAll(object.cell.kind === 'prop' ? 'vue-param-kind' : 'vue-inject-type', `${object.cell.vague}, so whether .value reads a ref here or a member of a plain object cannot be told.`, node);
      }
    } else if (object && object.is !== 'attrs' && this.meaning(node, how, scope)?.is === 'ref') {
      this.report.loseAll('vue-ref-as-value', 'A ref is used here as an object, without .value; the form has values only.', node);
    }
    return null;
  }

  /** `typeof $slots.title === 'function'`: a slot is a function where it is given, and never anything else. */
  private slotKind(node: t.BinaryExpression, scope: Scope, how: Rewriting): t.Expression | null {
    const { left, right, operator } = node;
    if (!t.isUnaryExpression(left, { operator: 'typeof' }) || !t.isStringLiteral(right) || !/^[!=]==?$/.test(operator)) return null;
    const m = this.meaning(left.argument, how, scope);
    if (m?.is !== 'slot') return null;
    this.report.took(node, left, right);
    this.tookChain(left.argument);
    const is = operator.startsWith('=');
    if (right.value !== 'function' && right.value !== 'undefined') return standsAt(t.booleanLiteral(!is), node);
    const given = this.read(m, left.argument)!;
    return standsAt(t.binaryExpression((right.value === 'function') === is ? '!=' : '==', given, t.nullLiteral()), node);
  }

  private vueCall(node: t.CallExpression | t.OptionalCallExpression, scope: Scope, unused: boolean, how: Rewriting): t.Expression | null {
    const callee = unwrap(node.callee as t.Expression);
    const args = (): t.CallExpression['arguments'] => node.arguments.map((a) => this.inside(a, scope, how, false));
    const [text] = this.own?.given(node, 'slotText') ?? [];
    if (text && this.meaning(text, how, scope)?.is === 'slot') {
      this.own!.tookCall(node);
      return args()[0] as t.Expression;
    }
    const m = this.meaning(callee, how, scope);
    if (m?.is === 'emit') return this.emit(node, args, unused);
    if (m?.is === 'slot') {
      // calling a slot gives its markup, which is what the prop holds
      this.tookChain(callee);
      this.report.took(node);
      const slot = this.read(m, callee)!;
      return node.arguments.length ? standsAt(t.callExpression(slot, args()), node) : slot;
    }
    if (m?.is === 'stop') {
      this.tookChain(callee);
      this.report.took(node);
      return standsAt(t.assignmentExpression('=', member(id(m.box), 'current') as t.MemberExpression, t.booleanLiteral(true)), node);
    }
    if (m?.is === 'getter' && !node.arguments.length) {
      this.tookChain(callee);
      this.report.took(node);
      return standsAt(copy(m.value), node);
    }
    if (m?.is === 'api') {
      this.report.took(callee);
      return this.api(m.name, node, scope, how, args);
    }
    return null;
  }

  /** `useModel(props, emit)`: emit handed on is a function that calls the prop of the event it is told. */
  private emitter(at: t.Node): t.Expression | null {
    if (!this.events.size) return null;
    const [event, values] = [freshName('event', this.names.taken), freshName('values', this.names.taken)];
    const listeners = new Map([...this.events].flatMap(([name, prop]): [string, string][] => [name, camelize(name), hyphenate(name)].map((x) => [x, prop])));
    const all = t.objectExpression([...listeners].map(([name, prop]) => t.objectProperty(propertyName(name), id(prop))));
    const call = t.optionalCallExpression(t.memberExpression(all, id(event), true), [t.spreadElement(id(values))], true);
    this.report.trust('vue-emit-handed-on', 'emit is handed on here; it is taken to be told only of the events the component declares.', at);
    return standsAt(t.arrowFunctionExpression([id(event), t.restElement(id(values))], t.blockStatement([t.expressionStatement(call)])), at);
  }

  private emit(node: t.CallExpression | t.OptionalCallExpression, args: () => t.CallExpression['arguments'], unused: boolean): t.Expression | null {
    const event = node.arguments[0] ? unwrap(node.arguments[0]) : null;
    const names = t.isStringLiteral(event) ? [event.value] : t.isTemplateLiteral(event) && !event.expressions.length ? [event.quasis[0]!.value.cooked ?? ''] : null;
    if (!names) {
      this.report.loseAll('vue-emit-name', 'The name of the event sent here is worked out while it runs, so which prop it calls cannot be told.', node);
      return null;
    }
    this.tookChain(node.callee);
    this.report.took(node, event);
    const [, ...rest] = args();
    const prop = eventProp(names[0]!);
    if (!this.sent.has(prop)) this.sent.set(prop, node);
    const sent = standsAt(t.optionalCallExpression(id(prop, event), rest, true), node);
    // emit gives nothing back, whatever the listener does
    return unused ? sent : standsAt(t.unaryExpression('void', sent), node);
  }

  /** The functions of Vue that may stand inside any code. The ones that belong to setup are read by setup.ts. */
  private api(name: string, node: t.CallExpression | t.OptionalCallExpression, scope: Scope, how: Rewriting, args: () => t.CallExpression['arguments']): t.Expression | null {
    const first = node.arguments[0];
    const m = first ? this.meaning(first, how, scope) : null;
    const same = (): t.Expression | null => {
      this.report.took(node);
      const value = args()[0];
      return t.isExpression(value) ? value : null;
    };
    switch (name) {
      case 'h':
      case 'createVNode':
        if (this.draw) return this.node(node, scope, how);
        break;
      case 'unref':
      case 'toValue':
        if (m?.is === 'ref') {
          this.report.took(node);
          this.tookChain(first!);
          return this.read(placeIn(m), first!);
        }
        if (name === 'toValue' && m?.is === 'getter') {
          this.report.took(node);
          this.tookChain(first!);
          return standsAt(copy(m.value), node);
        }
        if (name === 'toValue' && isFunc(first)) {
          this.report.took(node, first);
          return this.inside(called(first), scope, how, false);
        }
        // a caller gives the value of a ref, but a function that gives the value as it is
        if (name === 'unref' || (m?.is === 'place' && (m.cell.vague === undefined || m.cell.either))) return same();
        break;
      case 'toRaw':
      case 'markRaw':
      case 'readonly':
      case 'shallowReadonly':
        if (m?.is !== 'ref') return same();
        break;
      case 'isRef':
        if (m && !(m.is === 'place' && m.cell.vague !== undefined)) {
          this.report.leftOut(node);
          return standsAt(t.booleanLiteral(m.is === 'ref'), node);
        }
        break;
      case 'onWatcherCleanup':
        this.report.took(node);
        return standsAt(t.callExpression(t.identifier(ON_CLEANUP), args()), node);
      case 'nextTick':
      case '$nextTick':
        this.report.took(node);
        return standsAt(neutral('afterView', ...args().filter((a): a is t.Expression => t.isExpression(a))), node);
    }
    this.report.loseAll('vue-api', `The Vue reader has no reading for ${name}() used this way.`, node);
    return null;
  }

  /** `h(type, props, children)` */
  private node(node: t.CallExpression | t.OptionalCallExpression, scope: Scope, how: Rewriting): t.Expression | null {
    const args: t.Expression[] = [];
    for (const [i, a] of node.arguments.entries()) {
      if (!t.isExpression(a)) {
        this.report.loseAll('vue-h-arguments', 'What this draws is spread into the call, so its parts cannot be told.', node);
        return null;
      }
      const props = i === 1 ? unwrap(a) : null;
      // the tag is a name of a component and no value; what stands for it when it is one is worked out here all the same
      args.push(t.isObjectExpression(props) ? this.propsOf(props, scope, how) : i === 0 ? this.tagOf(a, scope, how) : this.inside(a, scope, how, false));
    }
    this.report.took(node);
    const [type] = node.arguments;
    const head = type && headOf(type);
    const nodes = this.draw!(node, args, head ? inScope(scope, head) : false);
    return nodes ? standsAt(markupValue(nodes), node) : id('undefined', node);
  }

  private tagOf(type: t.Expression, scope: Scope, how: Rewriting): t.Expression {
    const m = this.meaning(type, how, scope);
    if (!m) return this.inside(type, scope, how, false);
    if (m.is === 'api') return type;
    this.tookChain(type);
    return this.read(m.is === 'ref' ? placeIn(m) : m, type) ?? type;
  }

  /** The props of a node made by a call: what its listeners give back nobody reads, and `ref` is the ref itself. */
  private propsOf(props: t.ObjectExpression, scope: Scope, how: Rewriting): t.ObjectExpression {
    for (const p of props.properties) {
      if (t.isSpreadElement(p)) p.argument = this.inside(p.argument, scope, how, false);
      else if (t.isObjectProperty(p) && t.isExpression(p.value)) {
        const key = keyOf(p);
        const before = p.value;
        const ref = key === 'ref' ? this.meaning(p.value, how, scope) : null;
        if (ref?.is === 'ref' && ref.cell.kind === 'element' && !ref.path?.length) {
          this.tookChain(p.value);
          p.value = standsAt(boxOf(ref.cell), p.value);
        } else p.value = this.inside(p.value, scope, how, key !== null && /^on[^a-z]/.test(key));
        if (p.computed) p.key = this.inside(p.key as t.Expression, scope, how, false);
        if (p.value !== before) p.shorthand = false;
      } else this.inside(p, scope, how, false);
    }
    return props;
  }
}

/** `Parts` of `Parts.Item` */
function headOf(node: t.Node): string | null {
  const n = unwrap(node);
  return isMember(n) ? headOf(n.object) : t.isIdentifier(n) ? n.name : null;
}

/** The name one of the gathered attributes has in the form: the one a caller gives the prop by. */
function attrName(key: string): string {
  return /^on[A-Z]/.test(key) ? eventProp(key.slice(2, 3).toLowerCase() + key.slice(3)) : componentProp(key);
}
