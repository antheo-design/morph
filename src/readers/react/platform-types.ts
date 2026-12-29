import * as t from '@babel/types';

/**
 * The types of what every browser gives, for the few names that say it by themselves. A type written in the files is asked
 * first (types.ts), so this only answers where nothing else does. A name that code also uses for things of its own (`value`)
 * counts only where it can be nothing else (`event.target.value`).
 */
const TEXT = t.tsStringKeyword();
const NUMBER = t.tsNumberKeyword();
const YES_NO = t.tsBooleanKeyword();

const names = (list: string, type: t.TSType): [string, t.TSType][] => list.split(' ').map((n) => [n, type]);

/** Of any object: names of the DOM's own that nothing else has. */
const ANYWHERE = new Map<string, t.TSType>([
  ...names('clientX clientY pageX pageY screenX screenY movementX movementY offsetX offsetY deltaX deltaY offsetWidth offsetHeight offsetTop offsetLeft clientWidth clientHeight clientTop clientLeft scrollTop scrollLeft scrollWidth scrollHeight scrollX scrollY innerWidth innerHeight devicePixelRatio intersectionRatio naturalWidth naturalHeight selectionStart selectionEnd timeStamp', NUMBER),
  ...names('isIntersecting ctrlKey shiftKey metaKey altKey isContentEditable isComposing', YES_NO),
  ...names('innerHTML outerHTML textContent innerText tagName nodeName visibilityState', TEXT),
]);
/** Of what an event happened to. */
const OF_TARGET = new Map<string, t.TSType>([...names('value name id type className', TEXT), ...names('checked disabled open selected', YES_NO), ...names('valueAsNumber selectedIndex currentTime duration', NUMBER)]);
/** Of an object of the platform, by its name. */
const OF_NAME: Record<string, Map<string, t.TSType>> = {
  document: new Map([...names('hidden', YES_NO), ...names('title cookie referrer', TEXT)]),
  location: new Map(names('href hash pathname search host hostname origin protocol port', TEXT)),
  navigator: new Map([...names('onLine', YES_NO), ...names('language userAgent platform', TEXT)]),
};

export function platformMember(e: t.MemberExpression | t.OptionalMemberExpression): t.TSType | null {
  if (e.computed || !t.isIdentifier(e.property)) return null;
  const { name } = e.property;
  const { object } = e;
  const last = t.isIdentifier(object) ? object.name : (t.isMemberExpression(object) || t.isOptionalMemberExpression(object)) && t.isIdentifier(object.property) ? object.property.name : '';
  if (last === 'target' || last === 'currentTarget') return OF_TARGET.get(name) ?? ANYWHERE.get(name) ?? null;
  if (Object.hasOwn(OF_NAME, last)) return OF_NAME[last]!.get(name) ?? null;
  return ANYWHERE.get(name) ?? null;
}

/** `Date.now()`, `performance.now()`, `window.matchMedia(…)`. */
export function platformCall(object: t.Expression, method: string): t.TSType | null {
  if (t.isIdentifier(object, { name: 'Date' }) || t.isIdentifier(object, { name: 'performance' })) return method === 'now' ? NUMBER : null;
  if (t.isIdentifier(object, { name: 'JSON' }) && method === 'stringify') return TEXT;
  return null;
}

/** What `matchMedia` gives: the query that says whether it matches. */
export const MEDIA_QUERY = t.tsTypeLiteral([t.tsPropertySignature(t.identifier('matches'), t.tsTypeAnnotation(YES_NO)), t.tsPropertySignature(t.identifier('media'), t.tsTypeAnnotation(TEXT))]);
