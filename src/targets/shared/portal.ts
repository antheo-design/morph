import * as t from '@babel/types';

/** Whether an expression reads the page (`document`, `window`) as a free name: a template cannot reach either. */
export function readsPage(e: t.Node): boolean {
  let found = false;
  t.traverseFast(e, (n) => {
    if (t.isMemberExpression(n) && t.isIdentifier(n.object) && (n.object.name === 'document' || n.object.name === 'window')) found = true;
  });
  return found;
}

/**
 * Svelte's portal: an attachment that moves the element it sits on under the container and removes it when the
 * attachment is torn down (the block around it ends, or the component unmounts). The element is the one root of a
 * `{#key container}` block, so Svelte's own removal of that block reaches it wherever it is, and a new container
 * renders the children afresh there, as React does when a portal's container changes.
 */
export const SVELTE_PORTAL_SOURCE = `/** Renders the element under another container (a portal) while it is rendered here, and removes it after. */
function portal(container: Element | DocumentFragment | null | undefined) {
  return (node: Element) => {
    container?.appendChild(node);
    return () => node.remove();
  };
}`;
