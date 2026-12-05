import type { EmittedFile } from '../../../types.js';
import { importPath } from '../../shared/layout.js';

/** The module that types elements held as data and tests them, written once per conversion that uses it. */
export const MARKUP_MODULE_FILE = 'markup.ts';
/** The component that renders such a value as React renders a child, written once per conversion that uses it. */
export const MARKUP_VIEW_FILE = 'MarkupView.svelte';
export const MARKUP_VIEW = 'MarkupView';
export const MARKUP_TYPE = 'Markup';
export const MARKUP_ELEMENT_TYPE = 'MarkupElement';

const MODULE_SOURCE = `import type { Snippet } from 'svelte';

/**
 * An element built by script code, as React builds one: the snippet that draws it, React's key, and the values the
 * snippet reads, taken when the element was built.
 */
export interface MarkupElement {
  readonly key?: string | number | null;
  draw(element: MarkupElement): ReturnType<Snippet>;
  readonly [field: string]: unknown;
}

/** What React renders from a value: an element, text, a number, nothing, or a list of them. */
export type Markup = MarkupElement | string | number | bigint | boolean | null | undefined | readonly Markup[];

export function isElement(value: Markup): value is MarkupElement {
  return typeof value === 'object' && value !== null && 'draw' in value;
}

export function isList(value: Markup): value is readonly Markup[] {
  return Array.isArray(value);
}

/** The key a list item keeps from one render to the next: its own key, else its place (React's rule). */
export function keyOf(value: Markup, index: number): string {
  return isElement(value) && value.key != null ? \`k\${String(value.key)}\` : \`i\${index}\`;
}
`;

// M4: the list branch puts the focus back where React's commit does (a keyed item moved while focused)
function viewSource(modulePath: string, viewPath: string): string {
  const source = importPath(viewPath, modulePath);
  return `<script lang="ts">
  import ${MARKUP_VIEW} from './${viewPath.split('/').pop() ?? MARKUP_VIEW_FILE}';
  import { isElement, isList, keyOf, type Markup } from '${source}';

  let { value }: { value: Markup } = $props();

  // React puts the focus back on the element that had it once an update has moved it (a keyed item reordered)
  let focused: Element | null = null;
  $effect.pre(() => {
    if (isList(value)) focused = document.activeElement;
  });
  $effect(() => {
    if (!isList(value)) return;
    const el = focused;
    focused = null;
    if (el instanceof HTMLElement && el !== document.activeElement && el.isConnected) el.focus();
  });
</script>

{#if isList(value)}
  {#each value as item, i (keyOf(item, i))}<${MARKUP_VIEW} value={item} />{/each}
{:else if isElement(value)}
  {@render value.draw(value)}
{:else if typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint'}
  {value}
{/if}
`;
}

const used = new WeakSet<object>();

/** A component of the conversion holds elements as data: the two files are written once for it. */
export function useMarkupHelper(conversion: object): void {
  used.add(conversion);
}

/** The module and the renderer, when a component of the conversion holds elements as data; nothing otherwise. */
export function markupHelperFiles(conversion: object, modulePath: string, viewPath: string): EmittedFile[] {
  if (!used.has(conversion)) return [];
  return [
    { path: modulePath, contents: MODULE_SOURCE, kind: 'module' },
    { path: viewPath, contents: viewSource(modulePath, viewPath), kind: 'component' },
  ];
}
