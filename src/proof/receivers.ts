import * as t from '@babel/types';
import { bare, walk } from './forms.js';
import type { Values } from './local-values.js';
import type { Scope } from './scope.js';
import { ALWAYS_THERE, PAGE_OBJECTS, WINDOW_NAMES } from './standard.js';

/**
 * Whose method a call runs. `node.close()` closes a dialog of the page and makes the browser fire events; `modal.close()`
 * with what a hook gave runs somebody's code, which can do anything. The names of the browser's own methods say which it
 * is, except for the plain words in `SHARED_WORDS` (standard.ts), where only the object can tell.
 */

/** The object a chain of members and calls starts from: `document` for `document.querySelector(x).style`. */
function startOf(node: t.Node): t.Node {
  let at = bare(node);
  for (;;) {
    if (t.isMemberExpression(at) || t.isOptionalMemberExpression(at)) at = bare(at.object);
    else if ((t.isCallExpression(at) || t.isOptionalCallExpression(at) || t.isNewExpression(at)) && t.isExpression(at.callee)) at = bare(at.callee);
    else return at;
  }
}

/** Whether a chain reads a member that it does not call. */
function readsMember(node: t.Node): boolean {
  const at = bare(node);
  if (t.isMemberExpression(at) || t.isOptionalMemberExpression(at)) return true;
  if (!t.isCallExpression(at) && !t.isOptionalCallExpression(at) && !t.isNewExpression(at)) return false;
  const callee = bare(at.callee);
  return t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee) ? readsMember(callee.object) : !t.isIdentifier(callee);
}

/** Whether an object is the browser's or the language's for certain: an element in a ref, the document, or something one of them gave. */
export const isOfPage = (node: t.Node, scope: Scope, locals: Values): boolean => comesFrom(node, scope, locals, (name) => WINDOW_NAMES.has(name) || ALWAYS_THERE.has(name), new Set());

/** More that is known of the names in a piece of code. */
interface Known {
  /** what the names hold themselves, without what is put into a member of it (`canvas.width = size`) */
  itself?: Values;
  /** parameters that are elements by their type */
  typed?: ReadonlySet<string>;
}

/** Whether an object is one of the page itself, and not a list or map the language's own functions made. */
export const isPageObject = (node: t.Node, scope: Scope, locals: Values, { itself, typed }: Known = {}): boolean =>
  comesFrom(node, scope, locals, (name) => PAGE_OBJECTS.has(name) || (typed?.has(name) ?? false), new Set(), itself);

const PAGE_TYPE = /^(?:(?:HTML|SVG)\w*Element|Element|Document|CanvasRenderingContext2D|WebGL2?RenderingContext)$/;

/** The parameters that are elements of the page by their type (`element: HTMLCanvasElement`), wherever one of that name is. */
export function pageParameters(code: readonly t.Node[]): ReadonlySet<string> {
  const [yes, no] = [new Set<string>(), new Set<string>()];
  for (const root of code) {
    walk(root, (n) => {
      if (!t.isFunction(n)) return;
      for (const p of n.params) for (const [name, at] of Object.entries(t.getBindingIdentifiers(p))) (at === p && isPageType(at.typeAnnotation) ? yes : no).add(name);
    });
  }
  return new Set([...yes].filter((name) => !no.has(name)));
}

/** What a ref holds that is of the page by its type: `useRef<Animation | null>(null)`. */
const HELD_TYPE = /^(?:Animation|Event|MediaStream|AudioContext|Selection|Range)$/;

/** Whether a ref holds an object of the page, or nothing, by the type the file gives it. The name must be the browser's and not one of the file. */
export function holdsPageObject(common: string, scope: Scope): boolean {
  const step = scope.steps.find((s) => s.kind === 'box' && scope.common(s.name) === common);
  if (step?.kind !== 'box' || !step.type) return false;
  const kinds = (t.isTSUnionType(step.type) ? step.type.types : [step.type]).filter((x) => !t.isTSNullKeyword(x) && !t.isTSUndefinedKeyword(x));
  const { unit } = scope.file;
  const isOwn = (name: string): boolean => unit.imports.some((i) => i.local === name) || unit.types.some((s) => 'id' in s && t.isIdentifier(s.id, { name })) || scope.file.module.has(name);
  return kinds.length > 0 && kinds.every((x) => t.isTSTypeReference(x) && t.isIdentifier(x.typeName) && !isOwn(x.typeName.name) && (PAGE_TYPE.test(x.typeName.name) || HELD_TYPE.test(x.typeName.name)));
}

const isPageType = (note: t.Node | null | undefined): boolean => t.isTSTypeAnnotation(note) && t.isTSTypeReference(note.typeAnnotation) && t.isIdentifier(note.typeAnnotation.typeName) && PAGE_TYPE.test(note.typeAnnotation.typeName.name);

function comesFrom(node: t.Node, scope: Scope, locals: Values, counts: (global: string) => boolean, seen: ReadonlySet<string>, itself: Values = locals): boolean {
  const start = startOf(node);
  if (!t.isIdentifier(start)) return false;
  // what somebody put into a member only matters to code that reads a member; `canvas.getContext('2d')` calls one
  const held = (readsMember(node) ? locals : itself).get(start.name);
  if (held) return !seen.has(start.name) && held.every((v) => comesFrom(v, scope, locals, counts, new Set([...seen, start.name]), itself));
  const { kind, name } = scope.lookup(start.name);
  return kind === 'element' || (kind === 'box' && holdsPageObject(name, scope)) || (kind === 'global' && counts(start.name));
}

/** Whether an object comes from code the checker does not see, so that even `push` or `find` may be a function of its own. */
export function isFromElsewhere(node: t.Node, scope: Scope): boolean {
  const start = startOf(node);
  if (!t.isIdentifier(start)) return false;
  const named = scope.lookup(start.name);
  if (named.kind === 'module') return !named.node || !(t.isArrayExpression(bare(named.node)) || t.isObjectExpression(bare(named.node)) || t.isStringLiteral(bare(named.node)));
  return named.kind === 'hook' || named.kind === 'context' || named.kind === 'import';
}
