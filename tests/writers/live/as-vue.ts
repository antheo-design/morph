import generateModule from '@babel/generator';
import * as t from '@babel/types';
import { asLatest, asWrite } from '../../../src/form/names.js';
import { copy, walkPiece } from '../../../src/form/rename.js';
import { inScope } from '../../../src/form/scope.js';
import type { FormComponent, FormNode, FormStep, FormUnit, NameKind } from '../../../src/form/types.js';

/**
 * A form as a Vue component: cells are refs, so code reads the values of now because Vue does, not because this says so. It
 * knows the few parts the samples of these tests use and stops at anything else.
 */
const generate = generateModule.default;

/** Code with each name of the component read the way Vue reads it. */
function code(node: t.Node, names: ReadonlyMap<string, NameKind>): string {
  const held = (name: string): t.Expression | null => {
    const kind = names.get(name);
    if (kind === 'cell' || kind === 'derived') return t.memberExpression(t.identifier(name), t.identifier('value'));
    return kind === 'prop' ? t.memberExpression(t.identifier('props'), t.identifier(name)) : null;
  };
  const written = walkPiece(copy(node), {
    enter(n, place) {
      const latest = asLatest(n);
      if (latest) place.replace(held(latest)!);
    },
    leave(n, place) {
      const write = asWrite(n);
      if (write) place.replace(t.assignmentExpression('=', held(write.cell) as t.MemberExpression, write.value));
    },
    name(n, place) {
      if (place.role !== 'read' || inScope(place.scope, n.name) || (t.isCallExpression(place.parent) && asWrite(place.parent) && place.parent.arguments[0] === n)) return;
      const value = held(n.name);
      if (!value) return;
      if (t.isObjectProperty(place.parent)) place.parent.shorthand = false;
      place.replace(value);
    },
  });
  return generate(written).code;
}

function step(s: FormStep, names: ReadonlyMap<string, NameKind>): string {
  const c = (n: t.Node): string => code(n, names);
  switch (s.kind) {
    case 'cell':
      return `const ${s.name} = shallowRef(${s.init ? c(s.init) : ''});`;
    case 'derived':
      return `const ${s.name} = computed(() => (${c(s.value)}));`;
    case 'box':
      return `const ${s.name} = { current: ${s.init ? c(s.init) : 'undefined'} };`;
    case 'element':
      return `const ${s.name} = { current: null };`;
    case 'function':
      return `const ${s.name} = ${c(s.node)};`;
    case 'effect': {
      // Vue runs effects that follow their reads in the order they are written, so all kinds are made one of these; what a
      // list has nothing to do with is read where Vue does not look
      const flush = s.when === 'before-update' ? 'pre' : 'post';
      const run = `const stop = (() => ${c(s.body)})(); if (stop) undo(stop);`;
      if (s.deps === 'tracked') return `watchEffect((undo) => { ${run} }, { flush: '${flush}' });`;
      const list = s.deps === 'mount' ? [] : s.deps === 'every' ? null : s.deps;
      if (list) return `watchEffect((undo) => { void [${list.map(c).join(', ')}]; pauseTracking(); try { ${run} } finally { resetTracking(); } }, { flush: '${flush}' });`;
      break;
    }
    case 'run':
      return s.statements.map(c).join('\n');
  }
  throw new Error(`a ${s.kind} step has no Vue here`);
}

function node(n: FormNode, names: ReadonlyMap<string, NameKind>): string {
  const c = (x: t.Node): string => code(x, names);
  const all = (nodes: readonly FormNode[]): string => `[${nodes.map((x) => node(x, names)).join(', ')}]`;
  switch (n.kind) {
    case 'text':
      return JSON.stringify(n.value);
    case 'value':
      return `(${c(n.expr)})`;
    case 'element': {
      const attrs = n.attrs.map((a) => `${JSON.stringify(a.name)}: ${a.value === true ? '""' : c(a.value)}`);
      const events = n.events.map((e) => `${JSON.stringify(`on${e.name.charAt(0).toUpperCase()}${e.name.slice(1)}`)}: heard(${c(e.handler)}, ${JSON.stringify(e.first)})`);
      const refs = n.ref ? [`ref: ${t.isIdentifier(n.ref) ? `(el) => { ${n.ref.name}.current = el; }` : c(n.ref)}`] : [];
      return `h(${JSON.stringify(n.tag)}, mergeProps(${[...attrs, ...refs].length ? `{ ${[...attrs, ...refs].join(', ')} }` : '{}'}, ${events.map((e) => `{ ${e} }`).join(', ') || '{}'}), ${all(n.children)})`;
    }
    case 'when':
      return n.branches.reduceRight((rest, b) => (b.test ? `(${c(b.test)}) ? h(Fragment, ${all(b.children)}) : ${rest}` : `h(Fragment, ${all(b.children)})`), 'null').replace(/^/, '(').concat(')');
    case 'each':
      return `(${c(n.list)}).map((${n.item ? c(n.item) : '_'}, ${n.index ?? '__'}) => h(Fragment, { key: ${n.key ? c(n.key) : (n.index ?? '__')} }, ${all(n.children)}))`;
    case 'group':
      return `h(Fragment, ${all(n.children)})`;
  }
  throw new Error(`a ${n.kind} node has no Vue here`);
}

/** The module of the unit's only component, exported as `Vue`. */
export function asVue(unit: FormUnit): string {
  const [c] = unit.components as [FormComponent];
  return `import { pauseTracking, resetTracking } from '@vue/reactivity';
import { computed, Fragment, h, mergeProps, nextTick, shallowRef, watchEffect } from 'vue';
const heard = (handler, first) => (event) => {
  if (first.includes('self') && event.target !== event.currentTarget) return;
  if (first.includes('stop')) event.stopPropagation();
  if (first.includes('prevent')) event.preventDefault();
  return handler(event);
};
const $afterView = (run) => nextTick(run);
${unit.module.map((s) => generate(s).code).join('\n')}
export const Vue = {
  props: ${JSON.stringify(c.props.map((p) => p.name))},
  setup(props) {
    ${c.steps.map((s) => step(s, c.names)).join('\n    ')}
    return () => ${node(c.view, c.names)};
  },
};
`;
}
