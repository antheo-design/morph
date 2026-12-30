import * as t from '@babel/types';
import { propLocal } from '../../form/names.js';
import { allNames, copy, freeNames, freshName, renameFree, renameInner, substitute } from '../../form/rename.js';
import { inScope, namesOf, unwrap } from '../../form/scope.js';
import type { FormProp } from '../../form/types.js';
import { walkCode } from '../../form/walk.js';
import { constant } from './body-view.js';
import { neutral } from './code.js';
import { ownNames, separateLocals } from './distinct.js';
import type { AnyFunction, Reading } from './reading.js';
import { argumentsOf, typeName, type Members } from './types.js';

/** What a component's first parameter says. */
export interface Props {
  props: FormProp[];
  rest: string | null;
  attributesOf: string | null;
  propsType: t.TSType | null;
  /** what the pattern does besides naming props, as constants of the body: nested patterns, and a default beside the bare prop */
  taken: { pattern: t.LVal; value: t.Expression; at: t.Node }[];
  /** where the component names the `ref` prop, when it does */
  ref: t.Node | null;
  /** the type written for that prop: `Ref<HTMLInputElement>` */
  refType: t.TSType | null;
}

interface Entry {
  /** the name callers use */
  name: string;
  /** what the form's code calls it (propLocal) */
  as: string;
  /** what the code of the component calls it: a name, or a pattern taken apart at once. Null when it has none (`props.size`) */
  local: t.LVal | null;
  fallback: t.Expression | null;
  at: t.Node;
}

/**
 * Reads the props and gives each one its public name in all of the component: `{ value: valueProp }` is read as `value`,
 * `props.size` as `size`. A state, constant or function that has a prop's public name steps aside (`value2`): the prop is the
 * thing callers know. Runs before anything else reads the component, and leaves every name in it distinct.
 *
 * `props` itself, handed on whole, is the props the component names together with the rest it does not (`{ ...props, size }`).
 * Written like that, a prop the caller left out would be there as `undefined`. Where that shows, as in
 * `{ ...DEFAULTS, ...props }`, the ones that are `undefined` are taken out again.
 *
 * `ref`: the second parameter of a `forwardRef`, which is a prop called `ref` like any other from here on.
 */
export function readProps(fn: AnyFunction, writtenType: t.TSType | null, ref: t.Identifier | null, r: Reading): Props {
  const [param] = fn.params;
  const target = t.isAssignmentPattern(param) ? param.left : param;
  const own = target && 'typeAnnotation' in target && t.isTSTypeAnnotation(target.typeAnnotation) ? target.typeAnnotation.typeAnnotation : null;
  const propsType = own ?? writtenType;
  const members = propsType ? r.kinds.membersOf(propsType) : null;
  const entries: Entry[] = ref ? [{ name: 'ref', as: 'ref', local: t.identifier(ref.name), fallback: null, at: ref }] : [];
  let rest: string | null = null;

  if (t.isAssignmentPattern(param)) r.file.account.leftOut(param.right);
  r.took(param, target);
  const takePattern = (pattern: t.ObjectPattern): void => {
    r.took(pattern);
    for (const p of pattern.properties) {
      if (t.isRestElement(p)) {
        r.took(p, p.argument);
        rest = t.isIdentifier(p.argument) ? p.argument.name : null;
        continue;
      }
      const name = t.isIdentifier(p.key) && !p.computed ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null;
      if (name === null || !t.isLVal(p.value)) {
        r.unread('react-computed-prop', 'A prop is taken out by a computed name, so which prop it is cannot be known.', p);
        continue;
      }
      r.took(p, p.key);
      const inner = t.isAssignmentPattern(p.value) ? p.value.left : p.value;
      if (t.isAssignmentPattern(p.value)) r.took(p.value);
      if (t.isIdentifier(inner)) r.took(inner);
      entries.push({ name, as: propLocal(name), local: inner as t.LVal, fallback: t.isAssignmentPattern(p.value) ? p.value.right : null, at: p });
    }
  };

  let whole: string | null = null;
  if (t.isObjectPattern(target)) takePattern(target);
  else if (t.isIdentifier(target)) whole = target.name;
  if (whole && t.isBlockStatement(fn.body)) {
    // `const { a, b = 1, ...rest } = props;` in the body is the same as in the parameter
    fn.body.body = fn.body.body.flatMap((s): t.Statement[] => {
      if (!t.isVariableDeclaration(s)) return [s];
      const kept = s.declarations.filter((d) => {
        if (!t.isObjectPattern(d.id) || !d.init || !t.isIdentifier(unwrap(d.init), { name: whole! })) return true;
        r.took(s, d, unwrap(d.init));
        takePattern(d.id);
        return false;
      });
      return kept.length === s.declarations.length ? [s] : kept.length ? [{ ...s, declarations: kept }] : [];
    });
  }
  if (whole) takeInBlocks(fn, whole, r);
  const bare = whole ? membersRead(fn, whole) : new Map<string, t.Node>();
  for (const [name, at] of bare) if (!entries.some((e) => e.name === name)) entries.push({ name, as: propLocal(name), local: null, fallback: null, at });
  const handedOn = whole !== null && readsWhole(fn, whole);
  // a prop the type names and the code never reads is still one callers can give; with a rest it is in there
  if (members && !rest && !handedOn) {
    const outside = freeNames(fn as t.Node);
    for (const [name, m] of members) {
      if (name === 'ref' || name === 'key' || entries.some((e) => e.name === name)) continue;
      if (outside.has(propLocal(name))) r.trust('react-prop-not-read', `The prop ${name} is in the type, but the component never reads it: the ${propLocal(name)} in its code is the file's. It is left out.`, m.node);
      else entries.push({ name, as: propLocal(name), local: null, fallback: null, at: m.node });
    }
  }
  // where the prop is also read without its default, the one with it is a value of its own
  const defaulted = entries.filter((e) => e.fallback && (handedOn || bare.has(e.name)));

  separateLocals(fn, [...entries.flatMap((e) => [e.as, ...namesOf(e.local)]), ...(rest ? [rest] : [])]);
  for (const e of defaulted) if (t.isIdentifier(e.local, { name: e.as })) e.local = moveAway(fn, e.as);
  const withDefault = defaulted.map((e) => ({ ...e, local: e.local! }));
  for (const e of defaulted) {
    e.local = null;
    e.fallback = null;
  }
  const locals = givePublicNames(fn, entries, withDefault, rest, whole, r);
  rest = locals.rest;
  // the ref of a `forwardRef` arrives beside the props and is not one of those that are handed on
  if (whole) rest = replaceWhole(fn, whole, entries.filter((e) => e.at !== ref), rest, r);

  const content = entries.find((e) => e.name === 'children');
  if (content?.fallback && standsIn(fn, content.as, content.fallback, r)) content.fallback = null;

  const props = entries.map((e): FormProp => propOf(e.name, e.at, e.fallback && neutral(e.fallback, r), members, r));
  for (const p of props) {
    const as = propLocal(p.name);
    if (r.names.has(as)) r.unread('react-prop-name-twice', `Two props of the component are both called ${as} in code.`, fn);
    r.declare(as, 'prop');
    if (p.markup) r.markupProps.add(as);
    if (p.type) r.types.set(as, p.optional && !p.fallback ? t.tsUnionType([p.type, t.tsUndefinedKeyword()]) : p.type);
  }
  if (rest) r.declare(rest, 'rest');
  return {
    props: props.filter((p) => p.name !== 'ref'),
    rest,
    attributesOf: members ? elementOf(members, r) : null,
    propsType,
    taken: locals.taken,
    ref: entries.find((e) => e.name === 'ref')?.at ?? null,
    refType: (ref && t.isTSTypeAnnotation(ref.typeAnnotation) ? ref.typeAnnotation.typeAnnotation : null) ?? props.find((p) => p.name === 'ref')?.type ?? null,
  };
}

/**
 * `const { size = 2, ...rest } = props` inside a block, as each branch of a component with several shapes has it. What it
 * takes is read as `props.size` where the block reads it. The pattern stays only for its rest, which is what the names in it
 * are left out of.
 */
function takeInBlocks(fn: AnyFunction, whole: string, r: Reading): void {
  walkCode(fn.body as t.Node, {
    enter(n, place) {
      if (!t.isBlockStatement(n) || n === fn.body || inScope(place.scope, whole)) return;
      n.body = n.body.flatMap((s): t.Statement[] => {
        if (!t.isVariableDeclaration(s) || s.kind !== 'const' || s.declarations.length !== 1) return [s];
        const [d] = s.declarations;
        if (!d || !t.isObjectPattern(d.id) || !d.init || !t.isIdentifier(unwrap(d.init), { name: whole })) return [s];
        const named = d.id.properties.filter((p): p is t.ObjectProperty => t.isObjectProperty(p));
        const plain = named.every((p) => !p.computed && t.isIdentifier(p.key) && (t.isIdentifier(p.value) || (t.isAssignmentPattern(p.value) && t.isIdentifier(p.value.left))));
        if (!plain) return [s];
        const made: t.Statement[] = [];
        for (const p of named) {
          const read = t.memberExpression(t.identifier(whole), t.identifier((p.key as t.Identifier).name));
          read.loc = p.key.loc;
          const local = (t.isAssignmentPattern(p.value) ? p.value.left : p.value) as t.Identifier;
          if (t.isAssignmentPattern(p.value)) {
            const value = t.conditionalExpression(t.binaryExpression('===', read, t.identifier('undefined')), p.value.right, copy(read));
            made.push(constant(local, value, p));
            r.took(p, p.key, p.value);
          } else {
            for (const other of n.body) if (other !== s) r.putIn(other, local.name, read);
            r.took(p, p.key, local);
          }
          p.value = t.identifier(freshName('unused', allNames(fn as t.Node)));
          p.shorthand = false;
        }
        if (named.length === d.id.properties.length) {
          r.took(s, d, d.id, unwrap(d.init));
          return made;
        }
        return [s, ...made];
      });
    },
  });
}

/** Whether `props` is read as a value and not only through its members. */
function readsWhole(fn: AnyFunction, whole: string): boolean {
  let found = false;
  walkCode(fn.body as t.Node, {
    enter: (n, place) => (memberOf(n, whole) !== null && !inScope(place.scope, whole) ? false : undefined),
    name: (n, place) => void (n.name === whole && !inScope(place.scope, whole) && (found = true)),
  });
  return found;
}

/** Gives a local another name in the component's body, so the name is free for the prop as callers give it. */
function moveAway(fn: AnyFunction, name: string): t.Identifier {
  const to = freshName(name, allNames(fn as t.Node));
  renameInner(fn as t.Node, name, to);
  renameFree(fn.body as t.Node, name, to);
  return t.identifier(to);
}

/** What a default does: it stands in for `undefined` and for nothing else. */
function orElse(prop: string, fallback: t.Expression): t.Expression {
  return t.conditionalExpression(t.binaryExpression('===', t.identifier(prop), t.identifier('undefined')), fallback, t.identifier(prop));
}

/**
 * A default for `children`, where they are only shown: it is what stands there when a parent gives none (`{children ?? 'Save'}`),
 * which is how the other frameworks write it. False where the code reads them in any other way.
 */
function standsIn(fn: AnyFunction, name: string, fallback: t.Expression, r: Reading): boolean {
  const shown: t.JSXExpressionContainer[] = [];
  let read = 0;
  walkCode(fn.body as t.Node, {
    enter(n, place) {
      if (!t.isJSXElement(n) && !t.isJSXFragment(n)) return;
      for (const c of n.children) if (t.isJSXExpressionContainer(c) && t.isIdentifier(c.expression, { name }) && !inScope(place.scope, name)) shown.push(c);
    },
    name: (n, place) => void (n.name === name && !inScope(place.scope, name) && read++),
  });
  if (!shown.length || shown.length !== read) return false;
  r.trust('react-children-default', "No parent hands `null` or `false` as the children: React would show nothing then, and not the component's own.", fallback);
  shown.forEach((c, i) => {
    const given = c.expression as t.Identifier;
    const value = t.logicalExpression('??', given, i ? copy(fallback) : fallback);
    value.loc = given.loc;
    c.expression = value;
  });
  return true;
}

/** The props read as `props.x`, with the first place of each. */
function membersRead(fn: AnyFunction, whole: string): Map<string, t.Node> {
  const found = new Map<string, t.Node>();
  walkCode(fn.body as t.Node, {
    enter(n, place) {
      const name = memberOf(n, whole);
      if (name !== null && !inScope(place.scope, whole) && !found.has(name)) found.set(name, n);
    },
  });
  return found;
}

function memberOf(n: t.Node, whole: string): string | null {
  if (!t.isMemberExpression(n) && !t.isOptionalMemberExpression(n) && !t.isJSXMemberExpression(n)) return null;
  const object = unwrap(n.object);
  if (!(t.isIdentifier(object) || t.isJSXIdentifier(object)) || object.name !== whole) return null;
  if (t.isJSXMemberExpression(n)) return n.property.name;
  if (!n.computed && t.isIdentifier(n.property)) return n.property.name;
  return n.computed && t.isStringLiteral(n.property) ? n.property.value : null;
}

function givePublicNames(fn: AnyFunction, entries: Entry[], withDefault: (Entry & { local: t.LVal })[], rest: string | null, whole: string | null, r: Reading): { rest: string | null; taken: Props['taken'] } {
  const taken: Props['taken'] = [];
  const names = allNames(fn as t.Node);
  for (const e of entries) names.add(e.as);
  const declared = new Set(ownNames(fn));
  const loose = new Set([...entries.flatMap((e) => namesOf(e.local)), ...withDefault.flatMap((d) => namesOf(d.local)), ...(rest ? [rest] : [])].filter((n) => !declared.has(n)));
  const rename = (from: string, to: string): void => {
    renameInner(fn as t.Node, from, to);
    // one taken out of `props` in the body is no longer declared there
    if (loose.has(from)) renameFree(fn as t.Node, from, to);
    for (const e of [...entries, ...withDefault]) {
      if (e.fallback) e.fallback = renamed(e.fallback, from, to);
      if (t.isIdentifier(e.local, { name: from })) e.local = t.identifier(to);
    }
    if (rest === from) rest = to;
  };
  const publicNames = new Set(entries.map((e) => e.as));
  for (const e of entries) {
    if (freeNames(fn as t.Node).has(e.as) && !loose.has(e.as) && !t.isIdentifier(e.local, { name: e.as })) {
      r.unread('react-prop-named-as-module-name', `The component reads ${e.as} from the file and also has a prop called ${e.name} under another name, so the two cannot both keep theirs.`, e.at);
    }
  }
  const localOf = new Map(entries.flatMap((e) => (t.isIdentifier(e.local) ? [[e.local.name, e.as] as const] : [])));
  // whatever else has a prop's public name moves out of the way first, also another prop's local name
  for (const n of new Set([...declared, ...loose])) {
    if (!publicNames.has(n) || localOf.get(n) === n || n === whole) continue;
    const fresh = freshName(n, names);
    names.add(fresh);
    rename(n, fresh);
    if (loose.delete(n)) loose.add(fresh);
  }
  for (const e of entries) {
    if (t.isIdentifier(e.local)) {
      if (e.local.name !== e.as) rename(e.local.name, e.as);
    } else if (e.local) taken.push({ pattern: e.local, value: t.identifier(e.as), at: e.at });
  }
  for (const d of withDefault) taken.push({ pattern: d.local, value: orElse(d.as, d.fallback!), at: d.at });
  for (const n of allNames(fn as t.Node)) r.taken.add(n);
  return { rest, taken };
}

/** Defaults hang on the pattern and not in the body, so they are renamed beside it. */
function renamed(e: t.Expression, from: string, to: string): t.Expression {
  return substitute(e, from, t.identifier(to));
}

/** `props.x` as `x`, and `props` on its own as the named props and the rest together. */
function replaceWhole(fn: AnyFunction, whole: string, entries: Entry[], rest: string | null, r: Reading): string | null {
  let gathered = rest;
  /** where `props` is the start of an object, so nothing before it can be replaced */
  const first = new Set<t.Node>();
  walkCode(fn.body as t.Node, {
    enter(n, place) {
      const head = t.isObjectExpression(n) ? n.properties[0] : null;
      if (t.isSpreadElement(head)) first.add(unwrap(head.argument));
      const name = memberOf(n, whole);
      if (name === null || inScope(place.scope, whole)) return;
      r.took(n, ...(t.isMemberExpression(n) || t.isOptionalMemberExpression(n) || t.isJSXMemberExpression(n) ? [n.object, unwrap(n.object), n.property] : []));
      if (t.isJSXMemberExpression(n)) {
        const id = t.jsxIdentifier(propLocal(name));
        id.extra = { value: true };
        id.loc = n.loc;
        return place.replace(id);
      }
      const id = t.identifier(propLocal(name));
      id.loc = n.loc;
      place.replace(id);
    },
    name(n, place) {
      if (n.name !== whole || inScope(place.scope, whole)) return;
      gathered ??= whole;
      if (entries.length === 0) return gathered === whole ? undefined : place.replace(t.identifier(gathered));
      const plain = t.isJSXSpreadAttribute(place.parent) || first.has(n);
      r.trust('react-props-whole', `${whole} is handed on whole, with ${entries.map((e) => e.name).join(', ')} written out beside the rest. A prop that is left out and one that is given as undefined are the same here.`, n);
      const named = entries.map((e) => (e.as === e.name ? t.objectProperty(t.identifier(e.name), t.identifier(e.name), false, true) : t.objectProperty(t.stringLiteral(e.name), t.identifier(e.as))));
      r.took(n);
      if (t.isObjectProperty(place.parent)) place.parent.shorthand = false;
      const all = t.objectExpression([t.spreadElement(t.identifier(gathered)), ...named]);
      place.replace(plain ? all : withoutUndefined(all));
    },
  });
  return gathered;
}

/** `Object.fromEntries(Object.entries(object).filter(([, given]) => given !== undefined))` */
function withoutUndefined(object: t.Expression): t.Expression {
  const of = (name: string): t.MemberExpression => t.memberExpression(t.identifier('Object'), t.identifier(name));
  const given = t.arrowFunctionExpression([t.arrayPattern([null, t.identifier('given')])], t.binaryExpression('!==', t.identifier('given'), t.identifier('undefined')));
  return t.callExpression(of('fromEntries'), [t.callExpression(t.memberExpression(t.callExpression(of('entries'), [object]), t.identifier('filter')), [given])]);
}

function propOf(name: string, at: t.Node, fallback: t.Expression | null, members: Members | null, r: Reading): FormProp {
  const member = members?.get(name);
  const type = member?.type ?? null;
  const prop: FormProp = { name, type: type && copy(type), optional: member ? member.optional : fallback !== null || members === null || !members.whole, fallback, markup: name === 'children', at: r.at(at) };
  if (!type) return prop;
  const kinds = r.kinds.kindsOf(type);
  if (kinds?.has('markup')) prop.markup = true;
  const fn = kinds?.has('function') ? r.kinds.functionType(type) : null;
  const gives = fn?.typeAnnotation && r.kinds.kindsOf(fn.typeAnnotation.typeAnnotation);
  if (fn && gives?.has('markup')) {
    prop.markup = true;
    prop.args = fn.parameters.map((p, i) => (t.isIdentifier(p) ? p.name : `given${i ? i + 1 : ''}`));
  }
  return prop;
}

/** The element whose attributes a component takes, from the type it extends. */
function elementOf(members: Members, r: Reading): string | null {
  for (const type of members.outside) {
    const last = typeName(type).split('.').pop() ?? '';
    const [first] = argumentsOf(type);
    if (/^(ComponentProps|ComponentPropsWithRef|ComponentPropsWithoutRef|HTMLMotionProps|SVGMotionProps|JSX\.IntrinsicElements)$/.test(last) && first) {
      const tags = r.kinds.literals(first);
      if (tags?.length === 1) return tags[0]!;
      continue;
    }
    const byAttributes = /^(\w+?)HTMLAttributes$/.exec(last);
    if (byAttributes && ATTRIBUTE_TYPES[byAttributes[1]!.toLowerCase()]) return ATTRIBUTE_TYPES[byAttributes[1]!.toLowerCase()]!;
    if (/^(HTML|SVG|DOM|Aria)Attributes$|^SVGProps$|^DetailedHTMLProps$/.test(last) && first) {
      const inner = t.isTSTypeReference(first) ? typeName(first) : '';
      const tag = tagOfInterface(inner);
      if (tag) return tag;
    }
  }
  return null;
}

const ATTRIBUTE_TYPES: Record<string, string> = {
  anchor: 'a', button: 'button', input: 'input', select: 'select', textarea: 'textarea', label: 'label', form: 'form', img: 'img', li: 'li', ol: 'ol',
  table: 'table', td: 'td', th: 'th', video: 'video', audio: 'audio', canvas: 'canvas', details: 'details', dialog: 'dialog', fieldset: 'fieldset',
  iframe: 'iframe', option: 'option', output: 'output', progress: 'progress', meter: 'meter', time: 'time', source: 'source',
};
const INTERFACES: Record<string, string> = {
  Anchor: 'a', Paragraph: 'p', UList: 'ul', OList: 'ol', LI: 'li', Image: 'img', TableRow: 'tr', TableSection: 'tbody', TableCell: 'td', DList: 'dl', Quote: 'blockquote', HR: 'hr', BR: 'br', TextArea: 'textarea', FieldSet: 'fieldset', IFrame: 'iframe',
};

/** `HTMLDivElement` is a div. Null for one that several tags share (`HTMLElement`, `HTMLHeadingElement`). */
function tagOfInterface(name: string): string | null {
  const m = /^(HTML|SVG)(\w+)Element$/.exec(name);
  if (!m || m[2] === 'Heading') return null;
  return INTERFACES[m[2]!] ?? (m[1] === 'SVG' ? m[2]!.charAt(0).toLowerCase() + m[2]!.slice(1).replace(/^VG$/, 'vg') : m[2]!.toLowerCase());
}
