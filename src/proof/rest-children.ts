import * as t from '@babel/types';
import type { At, FormComponent, FormNode, FormUnit } from '../form/types.js';
import { bare } from './forms.js';

/** Elements that cannot hold content, or make something else of it. */
const NO_CONTENT = new Set('area base br col embed hr img input link meta source track wbr textarea'.split(' '));

/** React's own types for the attributes of an element, and those of a phone's parts; each has `children` among them. */
const HAS_CHILDREN = /(Attributes|HTMLProps|SVGProps|MotionProps|PropsWithChildren)$|^(View|Text|Pressable|ScrollView)Props$|^ComponentProps(With(out)?Ref)?$/;

/** Whether parents can write content inside a component: what its props' type says, `null` when that cannot be told. */
function takesContent(type: t.TSType | null | undefined, file: FormUnit, seen: ReadonlySet<string> = new Set()): boolean | null {
  const any = (all: (boolean | null)[]): boolean | null => (all.includes(true) ? true : all.includes(null) ? null : false);
  const members = (list: t.TSTypeElement[]): boolean => list.some((m) => 'key' in m && (t.isIdentifier(m.key, { name: 'children' }) || t.isStringLiteral(m.key, { value: 'children' })));
  if (!type) return null;
  if (t.isTSParenthesizedType(type)) return takesContent(type.typeAnnotation, file, seen);
  if (t.isTSTypeLiteral(type)) return members(type.members);
  if (t.isTSIntersectionType(type) || t.isTSUnionType(type)) return any(type.types.map((x) => takesContent(x, file, seen)));
  if (!t.isTSTypeReference(type)) return null;
  const name = t.isIdentifier(type.typeName) ? type.typeName.name : type.typeName.type === 'TSQualifiedName' ? type.typeName.right.name : '';
  const [first, second] = type.typeParameters?.params ?? [];
  if (/^(Partial|Required|Readonly)$/.test(name)) return takesContent(first, file, seen);
  if (name === 'Omit') {
    const left = second && (t.isTSUnionType(second) ? second.types : [second]);
    return left?.some((x) => t.isTSLiteralType(x) && t.isStringLiteral(x.literal, { value: 'children' })) ? false : takesContent(first, file, seen);
  }
  if (seen.has(name)) return false;
  const inside = new Set([...seen, name]);
  for (const s of file.types) {
    const own = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isTSTypeAliasDeclaration(own) && own.id.name === name) return takesContent(own.typeAnnotation, file, inside);
    if (t.isTSInterfaceDeclaration(own) && own.id.name === name) {
      const wider = (own.extends ?? []).map((x) => (t.isIdentifier(x.expression) ? takesContent(t.tsTypeReference(x.expression, x.typeParameters), file, inside) : null));
      return any([members(own.body.body), ...wider]);
    }
  }
  return HAS_CHILDREN.test(name) || null;
}

export interface WithContent {
  of: FormComponent;
  /** the content rides in the rest of the props, and was written down */
  carried: boolean;
  /** where React would show content that nothing says a parent can give; null when that is settled */
  unsettled: At | null;
}

/**
 * In React the content of a component is a prop like any other. `function Card({ className, ...props })` that ends in
 * `<div {...props} />` shows what a parent writes inside `<Card>`, without a word about it in the file. The other
 * frameworks need a slot there. So that the two can meet, this writes down what React does: the spread element shows the
 * children, unless it has content of its own, which wins.
 *
 * The component comes back as it is when no parent can give content: nothing spreads the other props on something that
 * can hold it, or its type names every prop and `children` is none of them. When the type does not say (there is none, or
 * it comes from another file) and the output has no place for content either, the two may differ, and that is said.
 */
function withRestChildren(react: FormComponent, output: FormComponent, file: FormUnit, on: 'anything' | 'components' = 'anything'): WithContent {
  const asItIs: WithContent = { of: react, carried: false, unsettled: null };
  if (!react.rest || react.props.some((p) => p.name === 'children')) return asItIs;
  const element = react.attributesOf;
  const taken = output.props.some((p) => p.name === 'children');
  const known = taken || (element === null ? takesContent(react.propsType, file) : !NO_CONTENT.has(element));
  if (known === false) return asItIs;
  let found: At | null = null;
  const slot = (at: FormNode['at']): FormNode => ((found = at), { kind: 'slot', name: 'children', args: [], fallback: [], at });
  const isRest = (a: { name: string; value: t.Expression | true }): boolean => a.name === '...' && a.value !== true && t.isIdentifier(bare(a.value), { name: react.rest! });
  const go = (n: FormNode): FormNode => {
    switch (n.kind) {
      case 'element': {
        const spread = n.attrs.find(isRest);
        return on === 'anything' && !n.children.length && spread && !NO_CONTENT.has(n.tag) ? { ...n, children: [slot(spread.at)] } : { ...n, children: n.children.map(go) };
      }
      case 'component': {
        const spread = n.props.find(isRest);
        const slots = n.slots.map((s) => ({ ...s, children: s.children.map(go) }));
        const own = slots.some((s) => s.name === 'children') || n.props.some((p) => p.name === 'children');
        return { ...n, slots: spread && !own ? [...slots, { name: 'children', args: [], children: [slot(spread.at)] }] : slots };
      }
      case 'when':
        return { ...n, branches: n.branches.map((b) => ({ ...b, children: b.children.map(go) })) };
      case 'slot':
        return { ...n, fallback: n.fallback.map(go) };
      case 'text':
      case 'value':
      case 'html':
        return n;
      default:
        return { ...n, children: n.children.map(go) };
    }
  };
  const view = go(react.view);
  if (!found) return asItIs;
  if (known === null) return { ...asItIs, unsettled: found };
  const names = new Map([...react.names, ['children', 'prop'] as const]);
  return { of: { ...react, names, view, props: [...react.props, { name: 'children', type: null, optional: true, fallback: null, markup: true, at: react.at }] }, carried: true, unsettled: null };
}

/**
 * Both components with that written down. React Native output is React, so there it is done on both sides, and what one
 * side shows says that parents can give it. In Svelte a component gets its content as the prop `children` too, which a
 * spread hands on like any other; an element shows nothing of it.
 */
export function withContent(react: FormComponent, output: FormComponent, files: { react: FormUnit; output: FormUnit }): { react: WithContent; output: FormComponent } {
  const first = withRestChildren(react, output, files.react);
  if (files.output.source !== 'react-native' && files.output.source !== 'svelte') return { react: first, output };
  const own = withRestChildren(output, first.of, files.output, files.output.source === 'svelte' ? 'components' : 'anything');
  return own.carried ? { react: first.carried ? first : withRestChildren(react, own.of, files.react), output: own.of } : { react: first, output };
}
