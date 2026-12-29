import type { AST } from 'svelte/compiler';
import type { Fragment, Part } from './nodes.js';

/**
 * Which text of a fragment Svelte puts on the page, and as what: the rule of its compiler (`clean_nodes`), step by step.
 * Space at the two ends goes. Beside an element or a block it becomes one space, or nothing in the elements that show
 * none. Beside `{value}` it stays as it is written, because the two are one text on the page.
 */
export interface Shown {
  /** nodes that stand on the page, with the text each text node has there */
  shown: { node: Part; text?: string }[];
  /** what is not in the flow: constants, snippets, the head and the window */
  aside: Part[];
  /** comments, and text that shows nothing */
  dropped: Part[];
}

export interface Surroundings {
  /** the element the fragment is in; null for a component, a block or the top */
  element: string | null;
  /** inside an `<svg>`, where space between shapes shows nothing */
  svg: boolean;
  /** inside `<text>` of an svg */
  svgText: boolean;
  /** `<pre>`, `<textarea>`, or the option `preserveWhitespace` */
  keeps: boolean;
}

const ASIDE = new Set(['ConstTag', 'DeclarationTag', 'DebugTag', 'SvelteBody', 'SvelteWindow', 'SvelteDocument', 'SvelteHead', 'TitleElement', 'SnippetBlock']);
/** Elements in which space between two others shows nothing. */
const SPACELESS = new Set(['select', 'tr', 'table', 'tbody', 'thead', 'tfoot', 'colgroup', 'datalist']);

const START = /^[ \t\r\n]+/;
const END = /[ \t\r\n]+$/;
const isBlank = (text: string): boolean => !/[^ \t\r\n]/.test(text);
/**
 * Svelte writes markup into template literals, and JavaScript reads every line break in one as `\n`, whatever the file has.
 * (A text it can work out while it compiles becomes a string and keeps the `\r` of a Windows file: the same line break,
 * and one that goes away when the file is saved elsewhere, so it is read as `\n` too.)
 */
export const lineBreaks = (text: string): string => text.replace(/\r\n?/g, '\n');

export function shownIn(fragment: Fragment, around: Surroundings): Shown {
  const aside: Part[] = [];
  const dropped: Part[] = [];
  let flow: { node: Part; text?: string }[] = [];
  for (const node of fragment.nodes) {
    if (node.type === 'Comment') dropped.push(node);
    else if (ASIDE.has(node.type)) aside.push(node);
    else flow.push(node.type === 'Text' ? { node, text: (node as AST.Text).data } : { node });
  }
  if (!around.keeps) {
    const drop = (one: { node: Part } | undefined): void => void (one && dropped.push(one.node));
    while (flow[0]?.text !== undefined && isBlank(flow[0].text)) drop(flow.shift());
    if (flow[0]?.text !== undefined) flow[0].text = flow[0].text.replace(START, '');
    while (flow.at(-1)?.text !== undefined && isBlank(flow.at(-1)!.text!)) drop(flow.pop());
    const last = flow.at(-1);
    if (last?.text !== undefined) last.text = last.text.replace(END, '');

    const spaceless = (around.svg && !around.svgText) || (around.element !== null && SPACELESS.has(around.element));
    flow = flow.filter((one, i) => {
      if (one.text === undefined) return true;
      const before = flow[i - 1];
      if (before?.node.type !== 'ExpressionTag') one.text = one.text.replace(START, before?.text !== undefined && END.test(before.text) ? '' : ' ');
      if (flow[i + 1]?.node.type !== 'ExpressionTag') one.text = one.text.replace(END, ' ');
      if (one.text && (one.text !== ' ' || !spaceless)) return true;
      dropped.push(one.node);
      return false;
    });
  }
  // a browser drops the first line break in a <pre> itself
  if (around.element === 'pre' && /^\r?\n$/.test(flow[0]?.text ?? '')) dropped.push(flow.shift()!.node);
  if (!around.keeps) flow.forEach((one, i) => (one.text = asWritten(one, flow[i - 1]?.node, flow[i + 1]?.node)));
  for (const one of flow) if (one.text !== undefined) one.text = lineBreaks(one.text);
  return { shown: flow, aside, dropped };
}

/**
 * Space that is written as an entity (`&#32;`). Svelte counts it as space where text stands beside `{value}`; text on its
 * own goes to the page as it is written, so there only the space around it that is really there was taken away.
 */
function asWritten(one: { node: Part; text?: string }, before: Part | undefined, after: Part | undefined): string | undefined {
  const { node, text } = one;
  if (text === undefined || node.type !== 'Text' || node.raw === node.data || [before, after].some((n) => n?.type === 'ExpressionTag')) return text;
  const taken = (space: RegExp): [number, string] | null => {
    const [found = ''] = space.exec(node.data) ?? [];
    const [literal = ''] = space.exec(node.raw) ?? [];
    return found.length === literal.length ? null : [literal.length, found];
  };
  const [start, end] = [taken(START), taken(END)];
  let out = text;
  // what the text begins with now is one space or none, in the place of all of `found`
  if (start) out = (START.exec(text)?.[0] && start[0] ? ' ' : '') + start[1].slice(start[0]) + text.replace(START, '');
  if (end) out = out.replace(END, '') + end[1].slice(0, end[1].length - end[0]) + (END.exec(text)?.[0] && end[0] ? ' ' : '');
  return out;
}
