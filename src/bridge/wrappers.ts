import type { BridgeComponent, BridgeProp } from './props.js';

/** What every wrapper is generated from. */
export interface WrapperInput {
  component: BridgeComponent;
  /** the specifier the wrapper imports the React original by */
  specifier: string;
}

const IDENT = /^[A-Za-z_$][\w$]*$/;

/** The local name the React original is imported as (the wrapper takes the component's own name). */
export function reactLocal(c: BridgeComponent): string {
  return `React${c.name}`;
}

function importLine(input: WrapperInput): string {
  const local = reactLocal(input.component);
  return input.component.exportName === 'default'
    ? `import ${local} from '${input.specifier}';`
    : `import { ${input.component.exportName} as ${local} } from '${input.specifier}';`;
}

/** React's own imports: ComponentProps only where the props type is read from the component. */
function reactImport(c: BridgeComponent): string {
  return c.noProps ? "import { createElement } from 'react';" : "import { createElement, type ComponentProps } from 'react';";
}

const quote = (name: string): string => (IDENT.test(name) ? name : `'${name}'`);

/** The wrapper's props type: React's own, without the props that cannot cross and with markup props narrowed to text. */
function propsType(c: BridgeComponent): string[] {
  const dropped = c.props.filter((p) => p.plan === 'drop' || p.plan === 'text');
  const text = c.props.filter((p) => p.plan === 'text');
  // a component with no parameter takes no props (React's ComponentProps of it is `unknown`)
  const lines = [c.noProps ? 'type ReactProps = Record<string, never>;' : `type ReactProps = ComponentProps<typeof ${reactLocal(c)}>;`];
  if (text.length) lines.push('/** Only text crosses into React: markup from this framework is not a React node. */', 'type TextOnly<T> = Extract<T, string | number | bigint | boolean | null | undefined>;');
  if (!dropped.length) {
    lines.push('type Props = ReactProps;');
    return lines;
  }
  const omit = dropped.map((p) => `'${p.name}'`).join(' | ');
  const narrowed = text.map((p) => `${quote(p.name)}${p.optional ? '?' : ''}: TextOnly<ReactProps['${p.name}']>`).join('; ');
  // a union of props types (`{ as: 'button' } | { as?: 'div' }`) stays a union: Omit alone would merge its members
  if (c.union) lines.push('/** Omit on each member of the union, so the union stays. */', 'type OmitEach<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;');
  lines.push(`type Props = ${c.union ? 'OmitEach' : 'Omit'}<ReactProps, ${omit}>${text.length ? ` & { ${narrowed} }` : ''};`);
  return lines;
}

const kebab = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([A-Z])([A-Z][a-z])/g, '$1-$2').toLowerCase();

function hasChildren(c: BridgeComponent): BridgeProp | undefined {
  return c.props.find((p) => p.name === 'children' && (p.plan === 'cross' || p.plan === 'text'));
}

/**
 * Vue 3: a component typed by the props type, with no runtime props: every attribute and listener (`@change` arrives as
 * `onChange`) goes to React as it is. The React root lives in one `div` with `display: contents`, made on mount,
 * rendered again on every update of the wrapper (any attribute that changes updates it), unmounted before the wrapper is.
 */
export function vueWrapper(input: WrapperInput): string {
  const c = input.component;
  const local = reactLocal(c);
  const children = hasChildren(c);
  const className = c.props.some((p) => p.name === 'className' && p.plan === 'cross');
  const body: string[] = [];
  body.push('    const host = ref<HTMLDivElement | null>(null);', '    let root: Root | null = null;');
  body.push('    const reactProps = (): ReactProps => {', '      const next: Record<string, unknown> = { ...attrs };');
  // Vue keeps `class` apart from the other attributes; React's name for it is className
  if (className) body.push("      if (typeof next['class'] === 'string') {", "        next['className'] = [next['className'], next['class']].filter(Boolean).join(' ');", "        delete next['class'];", '      }');
  else body.push(`      if ('class' in next) throw new Error('${c.name} (bridged React component) takes no class: the React ${c.name} has no className prop.');`);
  // Vue lets any component take a style written as a string; React takes an object only
  body.push(`      if (typeof next['style'] === 'string') throw new Error('${c.name} (bridged React component) takes style as an object (:style="{ ... }"), as React does.');`);
  if (children) body.push('      const text = slots.default ? slotText(slots.default()) : null;', "      if (text !== null) next['children'] = text;");
  else body.push(`      if (slots.default) throw new Error('${c.name} (bridged React component) takes no content: the React ${c.name} has no children prop.');`);
  if (c.noProps) body.push(`      if (Object.keys(next).length) throw new Error('${c.name} (bridged React component) takes no props.');`, '      return {};', '    };');
  else {
    body.push(
      '      // no runtime props are declared, so every prop arrives in attrs; `declared` (empty at run time) carries their',
      "      // type, Props, which the host's type check holds them to",
      '      return { ...declared, ...next };',
      '    };',
    );
  }
  body.push(
    `    const render = (): void => root?.render(createElement(${local}, reactProps()));`,
    '    onMounted(() => {',
    '      if (!host.value) return;',
    '      root = createRoot(host.value);',
    '      render();',
    '    });',
    '    onUpdated(render);',
    '    onBeforeUnmount(() => {',
    '      root?.unmount();',
    '      root = null;',
    '    });',
    // X6: Vue compiles a host's slot of text as stable, so a change of that text reaches the wrapper only if its render
    // reads the slot: reading it here makes the wrapper update (and onUpdated render React) when the text changes
    ...(children
      ? ['    return () => {', '      if (slots.default) slotText(slots.default());', "      return h('div', { ref: host, style: { display: 'contents' } });", '    };']
      : ["    return () => h('div', { ref: host, style: { display: 'contents' } });"]),
  );
  const vueImports = ['defineComponent', 'h', 'onBeforeUnmount', 'onMounted', 'onUpdated', 'ref', ...(children ? ['Comment', 'Fragment', 'Text', 'type VNode'] : [])].sort((a, b) => a.replace('type ', '').localeCompare(b.replace('type ', '')));
  const helper = children
    ? [
        '',
        '/** A default slot of text only becomes React\'s children; any other content is a host node React cannot render. */',
        'function slotText(nodes: VNode[]): string {',
        '  let text = \'\';',
        '  for (const node of nodes) {',
        '    if (node.type === Comment) continue;',
        // X6: text a host writes in a `<template v-if>` arrives wrapped in a keyed Fragment
        '    if (node.type === Fragment && Array.isArray(node.children)) {',
        '      text += slotText(node.children as VNode[]);',
        '      continue;',
        '    }',
        "    if (node.type !== Text || typeof node.children !== 'string') throw new Error('" + c.name + " (bridged React component) takes text as its content: a Vue element or component is not a React node.');",
        '    text += node.children;',
        '  }',
        '  return text;',
        '}',
      ]
    : [];
  return [
    '<script lang="ts">',
    reactImport(c),
    "import { createRoot, type Root } from 'react-dom/client';",
    `import { ${vueImports.join(', ')} } from 'vue';`,
    importLine(input),
    '',
    ...propsType(c),
    ...helper,
    '',
    `/** React's ${c.name}, mounted as it is inside this wrapper (bridge mode): not a Vue conversion. */`,
    'export default defineComponent<Props>(',
    `  (${c.noProps ? '_props' : 'declared'}, { attrs, slots }) => {`,
    ...body,
    '  },',
    `  { name: '${c.name}', props: [], inheritAttrs: false },`,
    ');',
    '</script>',
    '',
  ].join('\n');
}

/**
 * Svelte 5: the props as `$props()`, typed by the props type. One effect makes the React root in the wrapper's own
 * `div` (`display: contents`) and unmounts it when the component is destroyed; another renders React with the props
 * as they are now, and runs again when any of them changes.
 */
export function svelteWrapper(input: WrapperInput): string {
  const c = input.component;
  const local = reactLocal(c);
  const children = hasChildren(c);
  const guard = children
    ? [`    if (typeof next.children === 'function') throw new Error('${c.name} (bridged React component) takes text as its children: a Svelte snippet is not a React node.');`]
    : [];
  return [
    '<script lang="ts">',
    `  ${reactImport(c)}`,
    "  import { createRoot, type Root } from 'react-dom/client';",
    `  ${importLine(input)}`,
    '',
    ...propsType(c).map((l) => `  ${l}`),
    '',
    `  // React's ${c.name}, mounted as it is inside this wrapper (bridge mode): not a Svelte conversion`,
    '  const props: Props = $props();',
    '  let host: HTMLDivElement | undefined;',
    '  let root: Root | null = null;',
    '',
    '  $effect(() => {',
    '    if (!host) return;',
    '    const own = createRoot(host);',
    '    root = own;',
    '    return () => {',
    '      own.unmount();',
    '      root = null;',
    '    };',
    '  });',
    '',
    '  $effect(() => {',
    '    const next = { ...props };',
    ...guard,
    `    root?.render(createElement(${local}, next));`,
    '  });',
    '</script>',
    '',
    '<div bind:this={host} style="display: contents"></div>',
    '',
  ].join('\n');
}

/** The props an Angular wrapper takes as inputs: the ones the project's own source declares, named as identifiers. */
export function angularInputs(c: BridgeComponent): BridgeProp[] {
  return c.props.filter((p) => (p.plan === 'cross' || p.plan === 'text') && p.own && IDENT.test(p.name) && p.name !== 'constructor');
}

/**
 * Angular: a standalone OnPush component whose host element holds the React root (`display: contents`); one signal
 * input per prop the component declares; an after-render effect renders React with the inputs as they are now (it runs
 * again when one changes) and the root is unmounted when the component is destroyed.
 */
/**
 * X6: the Angular wrapper of a component that takes children. Its template projects the content between its tags into
 * one holder element; React's createRoot takes the wrapper's element and removes the holder at its first render, but
 * Angular keeps the projected nodes alive (and their bindings current) inside the detached holder. A mutation observer
 * on the holder re-runs the render; the holder's text (trimmed) becomes React's children, taking the place of the
 * `children` input as a Vue slot takes the place of the attribute; an element there throws the documented error.
 */
function angularWrapperWithContent(input: WrapperInput, inputs: BridgeProp[], typeOf: (p: BridgeProp) => string): string {
  const c = input.component;
  const local = reactLocal(c);
  const fields = inputs.map((p) => (p.optional || p.name === 'children' ? `  readonly ${p.name} = input<${typeOf(p)}>();` : `  readonly ${p.name} = input.required<${typeOf(p)}>();`));
  const values = inputs.filter((p) => p.name !== 'children').map((p) => `${p.name}: this.${p.name}()`);
  values.push('children: projectedText(holder) ?? this.children()');
  return [
    "import { afterRenderEffect, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, input, signal, viewChild } from '@angular/core';",
    reactImport(c),
    "import { createRoot } from 'react-dom/client';",
    importLine(input),
    '',
    ...propsType(c),
    '',
    '/** Text projected between the tags (formatting white space trimmed), or null when there is none; an element throws. */',
    'function projectedText(holder: HTMLElement): string | null {',
    "  let text = '';",
    '  for (const node of Array.from(holder.childNodes)) {',
    '    if (node.nodeType === Node.COMMENT_NODE) continue;',
    "    if (node.nodeType !== Node.TEXT_NODE) throw new Error('" + c.name + " (bridged React component) takes text as its content: an Angular element or component is not a React node.');",
    "    text += node.nodeValue ?? '';",
    '  }',
    '  const trimmed = text.trim();',
    '  return trimmed ? trimmed : null;',
    '}',
    '',
    `/** React's ${c.name}, mounted as it is inside this component's element (bridge mode): not an Angular conversion. */`,
    '@Component({',
    `  selector: '${kebab(c.name)}',`,
    '  changeDetection: ChangeDetectionStrategy.OnPush,',
    "  template: '<span #projected><ng-content /></span>',",
    "  host: { style: 'display: contents' },",
    '})',
    `export class ${c.name} {`,
    ...fields,
    "  private readonly projected = viewChild.required<ElementRef<HTMLElement>>('projected');",
    '  private readonly changed = signal(0);',
    '',
    '  constructor() {',
    '    const root = createRoot(inject<ElementRef<HTMLElement>>(ElementRef).nativeElement);',
    '    let watch: MutationObserver | null = null;',
    '    afterRenderEffect(() => {',
    '      const holder = this.projected().nativeElement;',
    '      this.changed();',
    '      if (!watch) {',
    '        watch = new MutationObserver(() => this.changed.update((n) => n + 1));',
    '        watch.observe(holder, { childList: true, characterData: true, subtree: true });',
    '      }',
    `      root.render(createElement(${local}, { ${values.join(', ')} } satisfies Props));`,
    '    });',
    '    inject(DestroyRef).onDestroy(() => {',
    '      watch?.disconnect();',
    '      root.unmount();',
    '    });',
    '  }',
    '}',
    '',
  ].join('\n');
}

export function angularWrapper(input: WrapperInput): string {
  const c = input.component;
  const local = reactLocal(c);
  const inputs = angularInputs(c);
  const typeOf = (p: BridgeProp): string => (p.plan === 'text' ? `TextOnly<ReactProps['${p.name}']>` : `ReactProps['${p.name}']`);
  const fields = inputs.map((p) => (p.optional ? `  readonly ${p.name} = input<${typeOf(p)}>();` : `  readonly ${p.name} = input.required<${typeOf(p)}>();`));
  const values = inputs.map((p) => `${p.name}: this.${p.name}()`);
  const object = values.length ? `{ ${values.join(', ')} }` : '{}';
  // X6: a component with children also takes text projected between its tags (as Vue's slot and Svelte's text do)
  if (hasChildren(c) && inputs.some((p) => p.name === 'children')) return angularWrapperWithContent(input, inputs, typeOf);
  return [
    "import { afterRenderEffect, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, input } from '@angular/core';",
    reactImport(c),
    "import { createRoot } from 'react-dom/client';",
    importLine(input),
    '',
    ...propsType(c),
    '',
    `/** React's ${c.name}, mounted as it is inside this component's element (bridge mode): not an Angular conversion. */`,
    '@Component({',
    `  selector: '${kebab(c.name)}',`,
    '  changeDetection: ChangeDetectionStrategy.OnPush,',
    "  template: '',",
    "  host: { style: 'display: contents' },",
    '})',
    `export class ${c.name} {`,
    ...fields,
    ...(fields.length ? [''] : []),
    '  constructor() {',
    '    const root = createRoot(inject<ElementRef<HTMLElement>>(ElementRef).nativeElement);',
    `    afterRenderEffect(() => root.render(createElement(${local}, ${object} satisfies Props)));`,
    '    inject(DestroyRef).onDestroy(() => root.unmount());',
    '  }',
    '}',
    '',
  ].join('\n');
}
