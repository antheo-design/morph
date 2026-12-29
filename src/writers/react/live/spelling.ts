import * as t from '@babel/types';
import type { FormComponent } from '../../../form/types.js';
import { walkComponent } from '../../../form/walk.js';
import { attrsOf } from './attributes.js';

/** Attributes React's types want as numbers. HTML has only text. */
const NUMBERS = /^(tabindex|rows|cols|colspan|rowspan|maxlength|minlength|size|span|start|aria-(level|posinset|setsize|valuemax|valuemin|valuenow|colcount|colindex|colspan|rowcount|rowindex|rowspan))$/;

/** Attributes as React's types want them: `tabindex="0"` as a number, and none at all for null. */
export function values(c: FormComponent): void {
  walkComponent(c, {
    node(n) {
      if (n.kind !== 'element' && n.kind !== 'component') return;
      for (const a of attrsOf(n)) {
        if (a.value === true || a.name === '...' || (n.kind === 'component' && a.name !== 'tabIndex')) continue;
        if (NUMBERS.test(a.name.toLowerCase()) && t.isStringLiteral(a.value) && /^-?\d+$/.test(a.value.value)) a.value = numberOf(Number(a.value.value));
        else a.value = withoutNull(a.value);
      }
    },
  });
}

const numberOf = (n: number): t.Expression => (n < 0 ? t.unaryExpression('-', t.numericLiteral(-n)) : t.numericLiteral(n));

/** `x ? 'a' : null` as `x ? 'a' : undefined`: for an attribute both mean that it is not there, and React's types know only one. */
export function withoutNull(e: t.Expression): t.Expression {
  if (t.isNullLiteral(e)) return t.identifier('undefined');
  if (t.isConditionalExpression(e)) {
    e.consequent = withoutNull(e.consequent);
    e.alternate = withoutNull(e.alternate);
  }
  return e;
}
