import * as t from '@babel/types';
import type { FormComponent, FormUnit } from '../../form/types.js';
import { walkComponent, walkUnit } from '../../form/walk.js';
import { isPaint } from './paint.js';
import { helperFile } from './parts.js';
import { eachMarkup } from './press.js';

/** How the page's file writes to a drawing: names it sets by `x.style.name = …` and by `x.setAttribute('name', …)`. */
export interface PageWrites {
  styles: ReadonlySet<string>;
  attributes: ReadonlySet<string>;
}

const memberOf = (n: t.Node | null | undefined, name: string): n is t.MemberExpression => (t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !n.computed && t.isIdentifier(n.property, { name });

export function pageWrites(units: readonly FormUnit[]): PageWrites {
  const styles = new Set<string>();
  const attributes = new Set<string>();
  for (const unit of units) {
    walkUnit(unit, {
      enter(n) {
        if (t.isAssignmentExpression(n) && t.isMemberExpression(n.left) && t.isIdentifier(n.left.property) && !n.left.computed && memberOf(n.left.object, 'style')) styles.add(n.left.property.name);
        const [first] = t.isCallExpression(n) || t.isOptionalCallExpression(n) ? n.arguments : [];
        if ((t.isCallExpression(n) || t.isOptionalCallExpression(n)) && memberOf(n.callee, 'setAttribute') && t.isStringLiteral(first)) attributes.add(first.value);
      },
    });
  }
  return { styles, attributes };
}

/** Helpers that do what a method of an element does, and let an element that is not there be. */
const METHODS: Readonly<Record<string, string>> = { scrollIntoView: 'scrollIntoView', scrollBox: 'scrollTo', scrollBoxBy: 'scrollBy' };

/**
 * A phone's elements have no `textContent` and no `setAttribute`: helpers write for them. Each such call is put back into
 * what a page says, so that both sides are compared as the same code. Must run while the parts still stand in what is
 * around them, because only the text of an element in a `WrittenWords` can be written: a call for any other one does
 * nothing on a phone, and stays as it is here.
 */
export function asPageWrites(unit: FormUnit, page: PageWrites): void {
  asPageTypes(unit);
  const helpers = new Map(unit.imports.filter((i) => /^(?:element-(?:words|shape|play)|browser-box|form-form)$/.test(helperFile(i.from) ?? '')).map((i) => [i.local, i.imported]));
  if (!helpers.size) return;
  for (const c of unit.components) {
    const heard = refsInWords(c, helpers);
    const hasWords = (x: t.Node): boolean => memberOf(x, 'current') && t.isIdentifier(x.object) && heard.has(x.object.name);
    walkComponent(c, {
      leave(n, place) {
        if (!t.isCallExpression(n) || !t.isIdentifier(n.callee)) return;
        const [on, value, more] = n.arguments;
        const name = helpers.get(n.callee.name);
        if (!t.isExpression(on)) return;
        const put = (made: t.Expression): void => place.replace({ ...made, loc: n.loc });
        const method = METHODS[name ?? ''];
        if (method) put(t.optionalCallExpression(t.optionalMemberExpression(on, t.identifier(method), false, true), n.arguments.slice(1), false));
        // this one needs its element, as the method does
        else if (name === 'animate') put(t.callExpression(t.memberExpression(on, t.identifier('animate')), n.arguments.slice(1)));
        else if (name === 'formData') put(t.newExpression(t.identifier('FormData'), n.arguments));
        else if (name === 'readWords' && hasWords(on)) put(t.memberExpression(on, t.identifier('textContent')));
        else if (name === 'writeWords' && hasWords(on) && t.isExpression(value) && t.isExpressionStatement(place.parent)) put(t.assignmentExpression('=', t.memberExpression(on, t.identifier(more ? 'innerText' : 'textContent')), value));
        else if (name === 'writeShape' && t.isObjectExpression(value)) {
          const made = shapeWrite(on, value, page);
          if (made) put(made);
        }
      },
    });
  }
}

/** The type of what `animate` gives goes by the browser's name again, so a ref that holds one is known for what it is. */
function asPageTypes(unit: FormUnit): void {
  const own = unit.imports.find((i) => i.imported === 'ElementAnimation' && helperFile(i.from) === 'element-animation');
  if (!own || unit.imports.some((i) => i.local === 'Animation')) return;
  unit.imports = unit.imports.filter((i) => i !== own);
  for (const { steps } of [...unit.components, ...unit.hooks]) {
    for (const s of steps) if ('type' in s && s.type) t.traverseFast(s.type, (n) => void (t.isIdentifier(n, { name: own.local }) && (n.name = 'Animation')));
  }
}

/** The refs given to elements whose text a phone can write. */
function refsInWords(own: FormComponent, helpers: ReadonlyMap<string, string>): Set<string> {
  const found = new Set<string>();
  eachMarkup(own, (n) => {
    if (n.kind !== 'component' || helpers.get(n.name) !== 'WrittenWords') return;
    // the first part in it is the one that is written
    const [held, ...others] = n.slots.filter((s) => s.name === 'children').flatMap((s) => s.children);
    if (held && !others.length && (held.kind === 'component' || held.kind === 'element') && t.isIdentifier(held.ref)) found.add(held.ref.name);
  });
  return found;
}

/** One attribute of a drawing, written the way the page's file writes it; null when that does not say which way. */
function shapeWrite(on: t.Expression, attributes: t.ObjectExpression, { styles, attributes: set }: PageWrites): t.Expression | null {
  const [only, ...others] = attributes.properties;
  if (others.length || !t.isObjectProperty(only) || only.computed || !t.isExpression(only.value)) return null;
  const name = t.isIdentifier(only.key) ? only.key.name : t.isStringLiteral(only.key) ? only.key.value : null;
  if (!name) return null;
  const dashed = name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  const attribute = isPaint(dashed) ? dashed : name;
  if (styles.has(name) === set.has(attribute)) return null;
  // the helper lets an element that is not there be
  if (set.has(attribute)) return t.optionalCallExpression(t.optionalMemberExpression(on, t.identifier('setAttribute'), false, true), [t.stringLiteral(attribute), only.value], false);
  return t.assignmentExpression('=', t.memberExpression(t.memberExpression(on, t.identifier('style')), t.identifier(name)), only.value);
}
