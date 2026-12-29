import * as t from '@babel/types';
import { unwrap } from '../../form/scope.js';
import type { Report } from './report.js';
import { isFunc, keyOf, membersOf, resultOf } from '../../form/live/tree.js';
import { chainOf } from '../../form/live/uses.js';
import type { Use } from './uses.js';

/**
 * What a component lets a parent reach through a ref: the names it exposes. `open`: it exposes something that is not
 * written out as an object, so any name may be there. Null when it says nothing, which for `<script setup>` means nothing
 * can be reached and for a component written with options means everything can.
 */
export interface Exposed {
  names: ReadonlySet<string>;
  open: boolean;
}

/** Reads what the argument of `defineExpose` or `expose` names, added to what was exposed before. */
export function exposedBy(given: t.Node | undefined, before: Exposed | null): Exposed {
  const node = given && unwrap(given);
  const members = t.isObjectExpression(node) ? membersOf(node) : null;
  return { names: new Set([...(before?.names ?? []), ...(members?.keys() ?? [])]), open: before?.open === true || (node !== undefined && !members) };
}

/** The option `expose: ['focus']`. */
export function exposedOption(value: t.Node): Exposed {
  const node = unwrap(value);
  const names = t.isArrayExpression(node) ? node.elements.map((e) => (t.isStringLiteral(e) ? e.value : null)) : [null];
  return { names: new Set(names.filter((n) => n !== null)), open: names.includes(null) };
}

/** What `expose` calls inside the option `setup`, called there directly or as a member of its context. */
export function exposedInSetup(options: t.ObjectExpression): Exposed | null {
  let found: Exposed | null = null;
  const setup = options.properties.find((p) => !t.isSpreadElement(p) && keyOf(p) === 'setup');
  const fn = t.isObjectProperty(setup) ? unwrap(setup.value) : setup;
  if (!fn || !(isFunc(fn) || t.isObjectMethod(fn))) return null;
  t.traverseFast(isFunc(fn) ? (resultOf(fn) ?? fn.body) : fn.body, (n) => {
    if (!t.isCallExpression(n)) return;
    const name = t.isIdentifier(n.callee) ? n.callee.name : t.isMemberExpression(n.callee) && t.isIdentifier(n.callee.property) ? n.callee.property.name : null;
    if (name === 'expose') found = exposedBy(n.arguments[0], found);
  });
  return found;
}

/**
 * Checks what code asks of a ref that holds another component. Vue puts the component's instance there, with its element
 * (`$el`), its props and, for one written with options, all it has. The form has what a component exposes, and no more.
 *
 * `exposed`: undefined for a component whose file is not here.
 */
export function checkReach(uses: Use[], tag: string, inList: boolean, exposed: Exposed | null | undefined, report: Report): void {
  for (const use of uses) {
    const { keys, whole } = chainOf(use);
    const path = use.template ? keys : keys.slice(1);
    const member = path[inList ? 1 : 0];
    if (typeof member === 'string' && member.startsWith('$')) {
      report.loseAll('vue-instance-member', `This reaches ${member} of <${tag}> through its ref; the form has only what a component exposes, so have it expose what is needed here.`, whole);
    } else if (exposed === null) {
      report.loseAll('vue-instance-member', `<${tag}> does not say what can be reached through a ref (defineExpose, or the option expose), so what is found here cannot be told.`, whole);
    } else if (exposed && typeof member === 'string' && !exposed.open && !exposed.names.has(member)) {
      report.loseAll('vue-instance-member', `<${tag}> does not expose ${member}.`, whole);
    }
  }
}
