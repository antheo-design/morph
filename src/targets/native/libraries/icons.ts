import * as t from '@babel/types';
import { attributeOf, viewOf } from '../elements/file.js';
import { isIconElement } from '../look/read/icons.js';
import type { NativeContext } from '../plan.js';
import { jsxNameOf, renameElement } from '../tree.js';

const PRESSED = ['onClick', 'onPress'];

/**
 * `<X onClick={close} />`: an SVG of a phone hears no press, so the icon becomes the content of a button. The look pass
 * may have made it a `ScopedIcon` by now, which already names the icon in `as`.
 */
export function pressIcons(ctx: NativeContext): void {
  const view = viewOf(ctx);
  for (const element of view.elements) {
    const { node, name } = element;
    if (!PRESSED.some((one) => attributeOf(node, one)) || !isIconElement(view, element)) continue;
    const now = jsxNameOf(node.openingElement.name);
    if (now === name) node.openingElement.attributes.unshift(t.jsxAttribute(t.jsxIdentifier('as'), t.jsxExpressionContainer(memberOf(name))));
    else if (!attributeOf(node, 'as')) continue;
    renameElement(node, ctx.helper('lib-icon-button', 'IconButton'));
  }
}

function memberOf(name: string): t.Expression {
  const [first = name, ...members] = name.split('.');
  return members.reduce<t.Expression>((object, member) => t.memberExpression(object, t.identifier(member)), t.identifier(first));
}
