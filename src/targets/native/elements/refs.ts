import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { NodeWrite } from '../plan.js';
import { findAutosize, type FoundWrite } from './autosize.js';
import { behind } from './behind.js';
import { bare, type FileView, type SourceElement } from './file.js';
import { CANVAS_TELLS, canSet, elementKinds, elementOf, has, isMadeLink, memberName, names, NOT_ON_A_PHONE, ON_KIND, outOfTypes } from './nodes.js';
import { asksForControl } from './inside.js';
import { ownAttribute } from './own.js';
import { MOVED } from './shows.js';
import { isBehaviour } from '../libraries/ui-sdk.js';

/**
 * What code asks of the nodes behind refs and events that a phone's node does not have (nodes.ts): styles, classes and
 * attributes to write, a document to search, handlers and animations to add. Each is recorded for the look, browser and
 * motion passes to do another way; what none of them takes is reported and left out, as it would stop the app (settle.ts).
 */

const CONTENT = new Set(['textContent', 'innerText', 'outerText', 'innerHTML', 'outerHTML', 'getHTML', 'setHTMLUnsafe', 'insertAdjacentHTML', 'insertAdjacentText', 'insertAdjacentElement', 'appendChild', 'append', 'prepend', 'insertBefore', 'moveBefore', 'removeChild', 'replaceChild', 'replaceChildren', 'replaceWith', 'remove', 'before', 'after']);
const SCROLLS = new Set(['scrollIntoView', 'scrollTo', 'scrollBy', 'scroll', 'scrollTop', 'scrollLeft']);
const QUERIES = new Set(['closest', 'matches', 'webkitMatchesSelector', 'querySelector', 'querySelectorAll', 'getElementsByClassName', 'getElementsByTagName', 'getElementsByTagNameNS', 'getAttribute', 'getAttributeNames', 'hasAttribute', 'hasAttributes']);
const ANIMATIONS = new Set(['animate', 'getAnimations']);
const HOLDERS = new Set(['style', 'classList', 'dataset', 'attributeStyleMap']);

/** How a member is used, and the expression that is the whole of it: the assignment, the call, or the member itself. */
export interface MemberUse {
  how: 'set' | 'call' | 'read';
  whole: NodePath;
}

export function useOfMember(member: NodePath): MemberUse {
  const { path, parent } = outOfTypes(member);
  if ((parent?.isAssignmentExpression() && path.key === 'left') || parent?.isUpdateExpression() || parent?.isUnaryExpression({ operator: 'delete' })) return { how: 'set', whole: parent };
  if ((parent?.isCallExpression() || parent?.isOptionalCallExpression()) && path.key === 'callee') return { how: 'call', whole: parent };
  return { how: 'read', whole: member };
}

const own = new WeakMap<FileView, Map<t.Node, t.Expression>>();

/** What handlers read of the attributes written on their own element, with the values that stand there. */
export const ownReads = (view: FileView): Map<t.Node, t.Expression> => own.get(view) ?? new Map<t.Node, t.Expression>();

/** Finds what code asks of nodes that a phone's nodes cannot do. Reads the tree only. */
export function findWrites(view: FileView): void {
  const { ctx } = view;
  if (!/\bref\b|[rR]ef\b|currentTarget|\btarget\b|(?:HTML|SVG)\w*Element|querySelector/.test(ctx.code)) return;
  const found = new Set<t.Node>();
  const writes: FoundWrite[] = [];
  const values = new Map<t.Node, t.Expression>();
  own.set(view, values);
  view.program.traverse({
    'MemberExpression|OptionalMemberExpression'(path: NodePath) {
      const { node } = path;
      const name = memberName(node);
      if (name === null || (!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) || !t.isExpression(node.object) || !isAsked(name)) return;
      const kinds = elementKinds(view, node.object, path, name);
      if (!kinds) return;
      const use = useOfMember(path);
      // `document.body.append(link)`, for a link that saves a file: the browser pass has another way
      if (use.how === 'call' && /^(?:append|appendChild|removeChild)$/.test(name) && isMadeLink(view, (use.whole.node as t.CallExpression).arguments[0] as t.Expression, path)) return;
      if ((use.how === 'set' ? canSet(kinds, name) : has(kinds, name)) && !isUntold(kinds, name, use)) return;
      if (isBehaviour(ctx, path)) return;
      const read = ownAttribute(view, path);
      if (read) return void values.set(read.whole.node, read.value);
      if (use.how === 'call' && asksForControl(view, use.whole)) return;
      const write = describe(path, name, use);
      if (!write || isPartOf(path, found)) return;
      found.add(write.node);
      const recorded: NodeWrite = { ...write, element: elementOf(view, node.object, path), takenBy: null };
      ctx.writes.push(recorded);
      writes.push({ write: recorded, path, kinds });
    },
  });
  findAutosize(view, writes);
  for (const { write, path } of writes) if (write.what === 'style' && !SHOWS_IN_TEXT.test(write.name ?? '')) for (const { node } of writtenTo(view, write, path)) MOVED.add(node);
}

/** What part of a sentence can be given on a phone as well. */
const SHOWS_IN_TEXT = /^(?:color|background(?:-?[cC]olor)?|opacity|visibility|pointer-?[eE]vents|cursor|will-?[cC]hange)$/;

/** The elements a style is written to, as far as they are known. `path` is `el.style`. */
function writtenTo(view: FileView, { element }: NodeWrite, path: NodePath): Iterable<SourceElement> {
  const { node } = path;
  if (element) return view.elements.filter((one) => one.node.openingElement.start === element.start);
  return (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && t.isExpression(node.object) ? behind(view, node.object, path).elements : [];
}

/** A listener on a canvas for something that no finger does. */
function isUntold(kinds: readonly string[], name: string, use: MemberUse): boolean {
  if (!/^(?:add|remove)EventListener$/.test(name) || !kinds.every((kind) => kind === 'HTMLCanvasElement')) return false;
  const type = firstString(use.whole.node);
  return type !== null && !CANVAS_TELLS.has(type);
}

/** `el.closest('li')?.getAttribute('id')` is one question: the first half goes with the second. */
function isPartOf(path: NodePath, found: ReadonlySet<t.Node>): boolean {
  for (let { path: at, parent } = outOfTypes(path); parent && (at.key === 'object' || at.key === 'callee'); { path: at, parent } = outOfTypes(parent)) if (found.has(parent.node)) return true;
  return false;
}

/** Names that are worth asking the type of what they are read from. */
function isAsked(name: string): boolean {
  return NOT_ON_A_PHONE.has(name) || SCROLLS.has(name) || CONTENT.has(name) || /^on[a-z]+$/.test(name) || SPECIFIC.has(name) || [...ON_KIND.values()].some((own) => own.has(name));
}

/** Members that some elements of a page have, which the helpers of the output do not add. */
const SPECIFIC = names(`disabled name type value defaultValue defaultChecked placeholder readOnly required min max step minLength maxLength pattern accept multiple list labels size options selectedOptions validity willValidate setCustomValidity setRangeText selectionDirection stepUp stepDown valueAsDate
  elements length action method href src srcset alt target rel download pathname hostname width height currentSrc decode htmlFor control open closedBy requestClose videoWidth videoHeight readyState networkState buffered seekable seeking ended error autoplay controls poster playsInline textTracks requestPictureInPicture requestVideoFrameCallback fastSeek canPlayType captureStream srcObject
  toDataURL toBlob transferControlToOffscreen contentWindow contentDocument rows cells createSVGPoint getElementById viewBox ownerSVGElement`);

type Asked = Pick<NodeWrite, 'node' | 'what' | 'name'>;

/** What a use of a member asks for. */
function describe(path: NodePath, name: string, use: MemberUse): Asked | null {
  if (HOLDERS.has(name)) return held(path, name);
  const asks = (what: NodeWrite['what'], of: string | null = name): Asked => ({ node: use.whole.node, what, name: of });
  if (name === 'className') return asks('class', null);
  if (/^(?:set|remove|toggle)Attribute/.test(name)) return asks('attribute', firstString(use.whole.node));
  if (QUERIES.has(name)) return asks('query');
  if (SCROLLS.has(name)) return asks('scroll');
  if (CONTENT.has(name)) return asks('content');
  if (ANIMATIONS.has(name)) return asks('animation');
  if (name === 'addEventListener' || name === 'removeEventListener') return asks('listener', firstString(use.whole.node));
  if (/^on[a-z]+$/.test(name)) return asks('listener', name.slice(2));
  return asks(use.how === 'set' ? 'attribute' : 'other');
}

/** `el.style.height = …`, `el.classList.add('on')`, `delete el.dataset.open`, `Object.assign(el.style, { … })`. */
function held(path: NodePath, name: string): Asked {
  const what = name === 'classList' ? 'class' : name === 'dataset' ? 'attribute' : 'style';
  const { path: holder, parent } = outOfTypes(path);
  if ((parent?.isMemberExpression() || parent?.isOptionalMemberExpression()) && holder.key === 'object') {
    const inner = memberName(parent.node);
    const use = useOfMember(parent);
    return { node: use.whole.node, what, name: use.how === 'call' ? firstString(use.whole.node) : inner };
  }
  if (parent?.isAssignmentExpression() && holder.key === 'left') return { node: parent.node, what, name: null };
  if (parent?.isCallExpression() && holder.key === 0 && memberName(parent.node.callee) === 'assign') return { node: parent.node, what, name: null };
  return { node: path.node, what, name: null };
}

function firstString(node: t.Node): string | null {
  const [first] = t.isCallExpression(node) || t.isOptionalCallExpression(node) ? node.arguments : [];
  return t.isExpression(first) && t.isStringLiteral(bare(first)) ? (bare(first) as t.StringLiteral).value : null;
}
