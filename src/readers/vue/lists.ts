import type { DirectiveNode } from '@vue/compiler-dom';
import * as t from '@babel/types';
import { neutral } from '../../form/calls.js';
import { copy } from '../../form/rename.js';
import { namesOf } from '../../form/scope.js';
import type { Written } from './markup.js';
import { bind, itemOf, parts, present, type Shape } from '../../form/live/shapes.js';
import { how, type Around, type Owner } from './view.js';

type For = Extract<Written, { is: 'for' }>;

export interface List {
  /** a list in every case, whatever the `v-for` goes through */
  from: t.Expression;
  item: t.LVal | null;
  index: string | null;
  /** what is declared for each row */
  inner: Around;
}

/**
 * Reads the head of a `v-for`. Vue goes through a list, an object (value, name, place), a number (from 1), a string or
 * anything that can be iterated, and through nothing for null; the form's `each` goes through a list, so the source is
 * written as the list Vue makes of it.
 */
export function openList(written: For, around: Around, o: Owner, at: DirectiveNode): List {
  const source = o.code.rewrite(copy(written.source), how(around));
  const shape = o.shapes.of(source, around.shapes);
  const kinds = parts(present(shape));
  const every = (...is: Shape['is'][]): boolean => kinds.every((k) => is.includes(k.is));
  const maybeNothing = parts(shape).some((p) => p.is === 'nothing');
  const or = (nothing: t.Expression): t.Expression => (maybeNothing ? t.logicalExpression('??', source, nothing) : source);

  // the names each row declares, with room made beside the component's own
  const aliases = written.aliases.filter((a): a is NonNullable<typeof a> => a !== null);
  const names = aliases.flatMap((a) => namesOf(a));
  // a plain name may end up as the text of `index`; a pattern stays code
  aliases.forEach((a) => t.isIdentifier(a) && o.report.took(a));
  const placed = o.code.rewrite(t.arrowFunctionExpression(aliases.map((a) => copy(a)) as t.ArrowFunctionExpression['params'], t.blockStatement([])), how(around)).params;
  const locals = new Map(around.locals);
  placed.flatMap((p) => namesOf(p)).forEach((name, i) => locals.set(names[i]!, { is: 'plain', name }));
  const next = placed[Symbol.iterator]();
  const [value, second, third] = written.aliases.map((a) => (a ? (next.next().value as t.LVal) : null));

  const shapes = new Map(around.shapes);
  const done = (from: t.Expression, item: Shape, pattern: t.LVal | null = value ?? null, index: t.LVal | null = second ?? null): List => {
    if (value) bind(value, item, shapes, o.shapes);
    if (index && !t.isIdentifier(index)) o.report.loseAll('vue-list-name', 'The second and third name of a v-for are plain names; this one is a pattern.', at);
    const place = t.isIdentifier(index) ? index.name : null;
    if (place) shapes.set(place, { is: 'number' });
    return { from, item: pattern, index: place, inner: { locals, shapes, inList: true } };
  };

  if (every('list')) return done(or(t.arrayExpression([])), itemOf(present(shape)));
  if (third || every('object')) {
    const call = (name: string): t.Expression => t.callExpression(t.memberExpression(t.identifier('Object'), t.identifier(name)), [or(t.objectExpression([]))]);
    const member = o.shapes.member(present(shape), null);
    if (!second) return done(call('values'), member);
    bind(second, { is: 'string' }, shapes, o.shapes);
    return done(call('entries'), member, t.arrayPattern([second as t.Identifier, (value ?? t.identifier('_')) as t.Identifier]), third ?? null);
  }
  if (every('number')) {
    const count = t.objectExpression([t.objectProperty(t.identifier('length'), or(t.numericLiteral(0)))]);
    const from = t.callExpression(t.memberExpression(t.identifier('Array'), t.identifier('from')), [count, t.arrowFunctionExpression([t.identifier('_'), t.identifier('i')], t.binaryExpression('+', t.identifier('i'), t.numericLiteral(1)))]);
    return done(from, { is: 'number' });
  }
  if (every('string')) return done(t.callExpression(t.memberExpression(or(t.stringLiteral('')), t.identifier('split')), [t.stringLiteral('')]), { is: 'string' });
  if (every('set', 'map')) return done(t.arrayExpression([t.spreadElement(or(t.arrayExpression([])))]), itemOf(present(shape)));
  if (second) o.report.lose('vue-list-kind', 'It cannot be told whether this v-for goes through a list or an object, and so whether its second name is a place or a key; give the value a type.', at);
  return done(neutral('items', source), itemOf(shape));
}
