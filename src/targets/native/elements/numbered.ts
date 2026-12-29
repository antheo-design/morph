import * as t from '@babel/types';
import { bare, viewOf, type SourceElement } from './file.js';
import { memberName } from './nodes.js';
import { HOLE } from './selectors.js';

/**
 * Variables whose names are put together when the app runs: code writes `--row-${row}` to an element, and what is inside it
 * asks for `var(--row-${row}, 0)`. A style has no name to look for then, so whoever asks is given what the hand of the
 * element holds under the name, there and then.
 */

/** A question in a template: the variable stands around its expression number `at`. */
export interface Asker {
  template: t.TemplateLiteral;
  at: number;
}

/** Whether a name is a variable with one part in it that is only known when it runs, after enough to tell it by. */
export const isNumbered = (name: string): boolean => /^--[\w-]{2,}\u0000[\w-]*$/.test(name);

const partsOf = (name: string): [string, string] => {
  const [before = '', after = ''] = name.split(HOLE);
  return [before, after];
};

/** A file kept as a text, such as the code an example shows. */
const isSource = (text: string): boolean => /\{[^]*\}/.test(text) && text.includes('\n');

/** Who asks for such a name, all of it in the markup of the element; null when it is asked for, or named, anywhere else. */
export function askersOf(element: SourceElement, name: string): Asker[] | null {
  const [before, after] = partsOf(name);
  const { conversion } = element.view.ctx;
  if (conversion.css.some(({ code }) => code.includes(before)) || conversion.rules.some((rules) => rules.includes(before))) return null;
  const askers: Asker[] = [];
  let isElsewhere = false;
  // rules in a text style something only where a <style> has it
  const hasStyles = [...conversion.files.values()].some((ctx) => viewOf(ctx).elements.some(({ tag }) => tag === 'style'));
  for (const ctx of conversion.files.values()) {
    if (!ctx.code.includes(before)) continue;
    const written = new Set<t.Node>();
    const read = (node: t.Node, isInside: boolean): void => {
      if (node === element.node) isInside = true;
      // the names of the writes themselves
      if (t.isCallExpression(node) || t.isOptionalCallExpression(node)) if (/^(?:set|remove)Property$/.test(memberName(node.callee) ?? '')) written.add(node.arguments[0] as t.Node);
      if (t.isStringLiteral(node) && node.value.includes(before) && (hasStyles || !isSource(node.value))) isElsewhere = true;
      if (t.isTemplateLiteral(node) && !written.has(node) && (hasStyles || node.expressions.length > 0 || !isSource(node.quasis[0]?.value.cooked ?? ''))) {
        node.quasis.forEach(({ value }, i) => {
          const text = value.cooked ?? '';
          if (!text.includes(before)) return;
          const isAsked = isInside && text.indexOf(before) === text.length - before.length && /var\(\s*$/.test(text.slice(0, -before.length)) && restOf(node.quasis[i + 1]?.value.cooked ?? '', after) !== null;
          if (isAsked) askers.push({ template: node, at: i });
          else isElsewhere = true;
        });
      }
      for (const key of t.VISITOR_KEYS[node.type] ?? []) {
        const child = (node as unknown as Record<string, t.Node | (t.Node | null)[] | null | undefined>)[key];
        for (const one of Array.isArray(child) ? child : [child]) if (one) read(one, isInside);
      }
    };
    read(ctx.ast.program, false);
  }
  return isElsewhere ? null : askers;
}

/** `, 0px) + 2px)` after the name: what counts when nothing is written, and what follows. */
function restOf(text: string, after: string): { otherwise: string; rest: string } | null {
  const found = text.startsWith(after) ? /^\s*(?:,([^()]*))?\)/.exec(text.slice(after.length)) : null;
  return found && { otherwise: (found[1] ?? '').trim(), rest: text.slice(after.length + found[0].length) };
}

/** Gives each question what the hand holds: `` `calc(${hand.text(`--row-${row}`) || '0'} * 1px)` ``. */
export function answer(askers: readonly Asker[], name: string, hand: string): void {
  const [before, after] = partsOf(name);
  const word = (text: string): t.TemplateElement => t.templateElement({ raw: text.replace(/[\\`$]/g, '\\$&'), cooked: text });
  for (const { template, at } of askers) {
    const { quasis, expressions } = template;
    const inner = expressions[at];
    const next = restOf(quasis[at + 1]?.value.cooked ?? '', after);
    if (!next || !t.isExpression(inner)) continue;
    const asked = t.templateLiteral([word(before), word(after)], [bare(inner)]);
    const text = (quasis[at]?.value.cooked ?? '').slice(0, -before.length).replace(/var\(\s*$/, '');
    quasis[at] = word(text);
    quasis[at + 1] = word(next.rest);
    expressions[at] = t.logicalExpression('||', t.callExpression(t.memberExpression(t.identifier(hand), t.identifier('text')), [asked]), t.stringLiteral(next.otherwise));
  }
}
