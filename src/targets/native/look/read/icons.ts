import type { Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { generate } from '../../../../analyzer/parse.js';
import { bare, type FileView, type SourceElement } from '../../elements/file.js';
import { itemsOf, leavesOf } from './leaves.js';
import { placeOf, returnsOf, type Place } from './place.js';

/** Packages whose components are icons, drawn as an SVG. */
const PACKAGES = /^(?:lucide-react|react-icons(?:\/|$)|@heroicons\/react|@radix-ui\/react-icons|@phosphor-icons\/react|phosphor-react|@tabler\/icons-react|react-feather|react-bootstrap-icons|@remixicon\/react|@hugeicons\/react|iconoir-react|@fortawesome\/react-fontawesome)/;

/** What says how the icons in it are drawn, and is none. */
const HOLDS = /(?:Context|Provider)$/;

/** What those packages call the type of an icon, or of what it takes. */
const TYPES = /\b(?:LucideIcon|LucideProps|IconType|TablerIcon|IconoirProps|RemixiconComponentType)\b/;

const OF_THE_WEB = /\b(?:IconType|TablerIcon|IconoirProps|RemixiconComponentType)\b/;

/** Whether an element is an icon of a library: by its import, by the names and tables that hold it, or by its type. */
export function isIconElement(view: FileView, { name, scope, node }: SourceElement): boolean {
  const [first = '', ...members] = name.split('.');
  if (!/^[A-Z]/.test(first) && !members.length) return false;
  const code = members.reduce<t.Expression>((object, member) => t.memberExpression(object, t.identifier(member)), t.identifier(first));
  return isIcon(code, placeOf(view, scope)) || isTyped(view, node, scope, first, members.length > 0);
}

/** Whether an icon may take its size from the text around it (`1em`), as those that lib-icons draws do: Lucide never does. */
export function followsText(view: FileView, { name, scope, node }: SourceElement): boolean {
  const [first = '', ...members] = name.split('.');
  const code = members.reduce<t.Expression>((object, member) => t.memberExpression(object, t.identifier(member)), t.identifier(first));
  const from = placeOf(view, scope);
  const all = itemsOf(code, from) ?? leavesOf(code, from);
  const sources = all.flatMap(({ node: one, place }) => {
    const at = t.isMemberExpression(one) && !one.computed ? one.object : one;
    return t.isIdentifier(at) ? (place.view.packageOf(at.name, place.scope) ?? []) : [];
  });
  return sources.length ? sources.some((source) => PACKAGES.test(source) && source !== 'lucide-react') : isTyped(view, node, scope, first, members.length > 0, OF_THE_WEB);
}

function isIcon(expression: t.Expression, from: Place): boolean {
  // `{links.map(({ icon: Icon }) => <Icon />)}`: each of them
  const all = itemsOf(expression, from) ?? leavesOf(expression, from);
  // beside those of a package, a table may hold drawings of the project that take what an icon takes (svgProps)
  const isOwn = ({ node }: { node: t.Node }): boolean => isDrawing(node);
  return all.some((one) => !isOwn(one)) && all.every(({ node, place }) => {
    if (isDrawing(node)) return true;
    // `import * as Icons from 'lucide-react'`: `Icons.Home`
    const name = (t.isMemberExpression(node) && !node.computed ? node.object : node) as t.Expression;
    const source = t.isIdentifier(name) ? place.view.packageOf(name.name, place.scope) : null;
    return source !== null && PACKAGES.test(source) && !HOLDS.test(t.isIdentifier(name) ? name.name : '');
  });
}

/** `(props) => <svg {...props}>…</svg>` */
function isDrawing(node: t.Node): boolean {
  if (!t.isFunction(node) || !node.params.length) return false;
  const made = returnsOf(node).map((one) => (t.isExpression(one) ? bare(one) : one));
  return made.length > 0 && made.every((one) => t.isJSXElement(one) && t.isJSXIdentifier(one.openingElement.name, { name: 'svg' }) && one.openingElement.attributes.some((a) => t.isJSXSpreadAttribute(a)));
}

/** An icon that is handed over is known by its type alone: `({ icon: Icon }: { icon: LucideIcon })`. */
function isTyped(view: FileView, node: t.JSXElement, scope: Scope, first: string, isMember: boolean, types = TYPES): boolean {
  const kind = scope.getBinding(first)?.kind;
  if (!isMember && (!kind || kind === 'module' || kind === 'hoisted')) return false;
  const start = node.openingElement.name;
  const at = t.isJSXMemberExpression(start) ? start.property.start : start.start;
  const type = typeof at === 'number' ? view.ctx.oracle.typeAt(view.ctx.file, at) : null;
  return !!type && types.test(generate(type).code);
}
