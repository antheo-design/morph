import * as t from '@babel/types';
import { traverse } from '../../../../analyzer/parse.js';
import type { NativeContext } from '../../plan.js';
import { attributeOf } from '../../elements/file.js';
import { isMotionElement } from '../../motion/elements.js';
import { jsxNameOf, renameElement } from '../../tree.js';
import { onlyWord, word, type Part } from '../css/value.js';
import type { Look } from '../engine.js';
import { PASSES, type LookElement, type Slot } from '../read/tree.js';

/** The attributes an element of a scene carries until every pass has said what it is, with the names they get then. */
export const DEEP = { mark: 'deepBox', perspective: 'deepPerspective', eye: 'deepEye', turns: 'deepTurns' } as const;
const NAMES: Readonly<Record<string, string>> = { [DEEP.perspective]: 'perspective', [DEEP.eye]: 'eye', [DEEP.turns]: 'turns' };

/** What takes a ref and a style, so that it can be turned itself: views of React Native, controls, and the boxes of the helpers. */
const HOSTS = /^(?:(?:View|Text|Image|ScrollView|Pressable|Button|Anchor|Box|Grid|ScopedText|Filtered|Skin|Sticky|Moving(?:View|Text|Image|ScrollView)|Measured(?:Table|Row|Cell))\d*|Animated\d*\.(?:View|Text|Image|ScrollView))$/;

/** The elements of Motion, which move by themselves and take what turns them from the scene. */
const MOVED = /^(?:Motion|Draggable|Gliding|Animated)[A-Z]\w*$/;

const IN_DEPTH = /^(?:rotate[xy]|rotate3d|translatez|translate3d|matrix3d|perspective)$/;

/** What an element is in a scene in three dimensions; null for one that is in none. */
export interface Role {
  /** what stands in it is seen from a point before it */
  isLookedInto: boolean;
  /** what stands in it is turned with it */
  turns: boolean;
  /** it stands in one of those itself */
  isSeen: boolean;
}

/** Tells the elements that make a space of three dimensions on the web: `perspective`, `preserve-3d`, and what stands in them. */
export class Scenes {
  private readonly roles = new Map<LookElement, Role | null>();

  constructor(private readonly look: Look) {}

  roleOf(element: LookElement): Role | null {
    const known = this.roles.get(element);
    if (known !== undefined) return known;
    // a component that stands in itself
    this.roles.set(element, null);
    const isLookedInto = this.isLookedInto(element);
    const turns = this.isSpace(element) && this.inside(element).some(({ element: one }) => !!one && this.hasDepth(one));
    const around = this.around(element);
    const isSeen = (turns && around.length > 0) || around.some((box) => (this.isTurned(box) ? true : this.hasDepth(element)));
    const role = isLookedInto || turns || isSeen ? { isLookedInto, turns, isSeen } : null;
    this.roles.set(element, role);
    return role;
  }

  /** What stands in a scene that cannot be seen from here, and so may be turned in it: a component of a package, `{children}`. */
  unknownIn(element: LookElement): Slot[] {
    return this.inside(element, true).filter(({ element: one }) => !one || one.tag === null);
  }

  /** Whether words stand right in a box that is turned with what is in it: they are no element that can be turned. */
  hasWords({ source, file }: LookElement): boolean {
    return !!source && source.node.children.some((child) => (t.isJSXText(child) ? child.value.trim() !== '' : t.isJSXExpressionContainer(child) && !t.isJSXEmptyExpression(child.expression) && !!file?.isWords(child.expression)));
  }

  /** Why an element of a scene that Motion turns does not move as it should here; null when it does. */
  stillIn(element: LookElement, turns: boolean): string | null {
    const { source } = element;
    if (source && isMotionElement(source)) return turns && paints(source.node) ? 'the colours and edges Motion gives this box while it turns lie flat here: give them to an element in it.' : null;
    const moves = this.look.some(element, (r) => isSaid(r.value('animation-name')) || (isSaid(r.value('transform')) && takesTime(r.value('transition-duration')) && r.value('transition-property').some((part) => /^(?:all|transform)$/.test(word(part) ?? ''))));
    return moves && this.isInMoved(element) ? 'it stands in a box that Motion turns, and its own animation or transition of its transform does not run in that: move it with Motion too.' : null;
  }

  private isInMoved(element: LookElement): boolean {
    return this.around(element).some((box) => this.isSpace(box) && ((!!box.source && isMotionElement(box.source)) || this.isInMoved(box)));
  }

  private isLookedInto(element: LookElement): boolean {
    return this.look.some(element, (r) => isSaid(r.value('perspective')));
  }

  /** `preserve-3d`, which what cuts off what stands out of a box takes away again. */
  private isSpace(element: LookElement): boolean {
    return this.look.some(element, (r) => r.word('transform-style') === 'preserve-3d' && ['overflow-x', 'overflow-y'].every((way) => /^(?:visible|)$/.test(r.word(way) ?? '')));
  }

  /** Whether a box that turns with what is in it is turned itself, or moved while the app runs. */
  private isTurned(box: LookElement): boolean {
    const isSpace = this.isSpace(box);
    return isSpace && (isTold(box) || this.look.some(box, (r) => isSaid(r.value('transform')) || isSaid(r.value('rotate')) || isSaid(r.value('scale')) || isSaid(r.value('translate'))) || this.around(box).some((one) => this.isTurned(one)));
  }

  /** Whether an element may leave the plane of the box it stands in. */
  private hasDepth(element: LookElement): boolean {
    if (isTold(element)) return true;
    if (this.isSpace(element) && this.inside(element).some(({ element: one }) => !!one && one !== element && this.hasDepth(one))) return true;
    return this.look.some(element, (r) => r.value('transform').some((part) => part.type === 'code' || (part.type === 'call' && IN_DEPTH.test(part.name))) || r.value('rotate').length > 1 || isSaid(r.value('animation-name')));
  }

  /** The boxes of a scene an element stands right in, also where it is the root of a component. */
  private around(element: LookElement, seen = new Set<LookElement>()): LookElement[] {
    if (seen.has(element)) return [];
    seen.add(element);
    let { parent } = element;
    while (parent?.source && PASSES.test(parent.source.name)) ({ parent } = parent);
    if (parent?.source) return this.isLookedInto(parent) || this.isSpace(parent) ? [parent] : [];
    // markup held in a constant that several places show
    if (element.elsewhere?.at.length) return element.elsewhere.at.filter((place) => this.isLookedInto(place) || this.isSpace(place));
    const fn = element.source?.path.findParent((p) => p.isFunction() && this.look.usesOf(p.node).length > 0)?.node;
    return fn ? this.look.usesOf(fn).filter((use) => use.source && use.file && this.look.rootOf(use.file.view, use.source) === element).flatMap((use) => this.around(use, seen)) : [];
  }

  /** What stands right in a box; the root of a component of the project for that component. */
  private inside(element: LookElement, all = false): Slot[] {
    const { file } = element;
    return (file?.childrenOf(element).flatMap((slot) => (slot.element ? [slot] : (file.heldBy(slot, element) ?? [slot]))) ?? []).flatMap((slot): Slot[] => {
      const { element: one } = slot;
      if (!one?.source) return all && slot.path ? [slot] : [];
      if (one.tag !== null || !one.file) return [slot];
      const root = this.look.rootOf(one.file.view, one.source);
      return [root ? { ...slot, element: root } : slot];
    });
  }
}

const isSaid = (value: readonly Part[]): boolean => value.length > 0 && onlyWord(value) !== 'none';

const takesTime = (durations: readonly Part[]): boolean => durations.some((part) => part.type !== 'comma' && !(part.type === 'number' && part.value === 0));

/** Whether a target of Motion on this element says something a box draws itself. */
const paints = (node: t.JSXElement): boolean => {
  let found = false;
  for (const name of ['initial', 'animate', 'exit', 'variants', 'whileTap', 'whileFocus', 'whileInView', 'whileDrag'])
    t.traverseFast(attributeOf(node, name) ?? t.nullLiteral(), (n) => void (t.isObjectProperty(n) && t.isIdentifier(n.key) && /^(?:background|border(?!.*Radius$)|boxShadow$|outline)/.test(n.key.name) && (found = true)));
  return found;
};

/** Whether code may turn it while the app runs. */
const isTold = ({ source }: LookElement): boolean => !!source && (isMotionElement(source) || attributeOf(source.node, 'ref') !== undefined);

/** The elements of a scene become `Deep`, written when every element is what it will be, and stay what they were in that (`is`). */
export function writeScenes(ctx: NativeContext): void {
  traverse(ctx.ast, {
    JSXElement: {
      exit({ node }) {
        const { openingElement } = node;
        const isOurs = (a: t.Node): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) && (a.name.name === DEEP.mark || a.name.name in NAMES);
        const own = openingElement.attributes.filter(isOurs);
        if (!own.length) return;
        openingElement.attributes = openingElement.attributes.filter((a) => !isOurs(a));
        const name = jsxNameOf(openingElement.name);
        const isMoved = MOVED.test(name);
        if (!isMoved && !HOSTS.test(name)) {
          ctx.report('native-style', 'warning', `<${name}> lies flat in its scene here, because a component of its own draws and moves it: turn a plain box around it.`, node.openingElement);
          return;
        }
        renameElement(node, ctx.helper('look-deep', 'Deep'));
        for (const a of own) {
          const now = NAMES[String((a.name as t.JSXIdentifier).name)];
          if (now) openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier(now), a.value));
        }
        if (isMoved) openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('isMoved')));
        if (name === 'View') return;
        const of = name.split('.').map((part): t.Expression => t.identifier(part)).reduce((from, part) => t.memberExpression(from, part));
        openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('is'), t.jsxExpressionContainer(of)));
      },
    },
  });
}
