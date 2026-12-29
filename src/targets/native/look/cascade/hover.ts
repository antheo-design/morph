import { attributeOf } from '../../elements/file.js';
import { onlyWord, type Part } from '../css/value.js';
import type { Rule } from '../css/sheet.js';
import type { Selector } from '../css/selector.js';
import type { LookElement } from '../read/tree.js';
import type { Formula } from '../world.js';
import { hearing, matches } from './match.js';

/** What a pointer has to rest on: an element of the component, or a `group` around it that cannot be seen from here. */
type Under = LookElement | 'outside';

/** What makes an element unseen, or impossible to touch, by property. */
const HIDES: Readonly<Record<string, (value: readonly Part[]) => boolean>> = {
  opacity: ([value, ...more]) => value?.type === 'number' && value.value === 0 && !more.length,
  visibility: (value) => /^(?:hidden|collapse)$/.test(onlyWord(value) ?? ''),
  display: (value) => onlyWord(value) === 'none',
  'pointer-events': (value) => onlyWord(value) === 'none',
};

const hidesIt = ({ name, value }: Rule['declarations'][number]): boolean => HIDES[name]?.(value) ?? false;

/** Whether a selector asks for a state such as `hover`, also inside `:is()`. */
export const asksFor = (selector: Selector, state: string): boolean => selector.compounds.some((c) => c.pseudos.some((p) => p.name.startsWith(state) || p.of?.some((s) => asksFor(s, state))));

/** `@media (hover: hover)`, which Tailwind puts around every style for hover. */
const asksForPointer = ({ kind, query }: Rule['around'][number]): boolean => kind === 'media' && /^\(\s*(?:any-)?hover\s*:\s*hover\s*\)(?:\s*and\s*\(\s*(?:any-)?pointer\s*:\s*fine\s*\))?$/i.test(query.trim());

/**
 * Nothing rests on a phone's screen, so styles for hover are left out. That would leave what is only there under a pointer
 * unseen for good: the bin of a row, the arrows of a carousel. An element that a browser never shows without a pointer
 * always looks here as it does under one, when it is something to press or holds that, and what makes room for it stays
 * away. What hover only decorates or explains (a glow, a tooltip) stays as unseen as it is in a browser at rest.
 */
export class HoverShown {
  private readonly under = new WeakMap<LookElement, ReadonlySet<Under>>();

  constructor(
    /** the rules that may be about an element, whatever they ask besides */
    private readonly rulesFor: (element: LookElement) => Iterable<Rule>,
  ) {}

  /** A rule about hover as it is on a phone, and when it holds there; null when it is taken as it is written, for a screen nothing rests on. */
  held(rule: Rule, element: LookElement): { rule: Rule; fit: Formula } | null {
    if (!element.file || !asksFor(rule.selector, 'hover')) return null;
    const { fit, under } = underPointer(rule, element);
    if (!under.length) return null;
    const hides = rule.declarations.filter(hidesIt);
    const shown = this.shownUnder(element);
    if (fit === false) {
      // `.row:not(:hover) .bin { opacity: 0 }`
      const rest = matches(rule.selector, element, hearing(rule.selector));
      return hides.length && rest !== false && under.some((one) => shown.has(one)) ? { rule: { ...rule, declarations: rule.declarations.filter((d) => !hidesIt(d)) }, fit: rest } : null;
    }
    const always = { ...rule, around: rule.around.filter((a) => !asksForPointer(a)) };
    if (under.every((one) => shown.has(one))) return { rule: always, fit };
    // the time of a message goes where its buttons come
    return hides.length && under.some((one) => this.brings(one, element)) ? { rule: { ...always, declarations: hides }, fit } : null;
  }

  /** What a pointer has to rest on for an element to be seen; empty when it is seen anyway, or is nothing to press. */
  private shownUnder(element: LookElement): ReadonlySet<Under> {
    const known = this.under.get(element);
    if (known) return known;
    const out = new Set<Under>();
    this.under.set(element, out);
    if (!element.source) return out;
    const rules = [...this.rulesFor(element)].filter(({ selector, origin }) => origin === 'author' && !selector.part);
    // what hides it, and does so whatever the state of the component or the width of the screen
    const hiding = rules.filter((rule) => rule.declarations.some(hidesIt) && !rule.around.length && matches(rule.selector, element, hearing(rule.selector)) === true);
    if (!hiding.length || !holdsControl(element)) return out;
    const hidden = new Set(hiding.flatMap((rule) => rule.declarations.filter(hidesIt).map(({ name }) => name)));
    for (const rule of rules) {
      if (!asksFor(rule.selector, 'hover')) continue;
      const { fit, under } = underPointer(rule, element);
      if (fit === false ? hiding.includes(rule) : rule.declarations.some((d) => hidden.has(d.name) && !hidesIt(d))) for (const one of under) out.add(one);
    }
    return out;
  }

  /** Whether resting there brings something to press. */
  private brings(under: Under, asking: LookElement): boolean {
    return asking.file?.elements.some((other) => (under === 'outside' || isInside(other, under)) && this.shownUnder(other).has(under)) ?? false;
  }
}

/** When a rule is about an element while a pointer rests where it asks for one, and where that is. */
function underPointer(rule: Rule, element: LookElement): { fit: Formula; under: Under[] } {
  const under: Under[] = [];
  const fit = matches(rule.selector, element, hearing(rule.selector, ({ kind, at, hover }) => {
    if (kind !== 'hover' && !(kind === 'outside' && hover)) return false;
    under.push(at ?? 'outside');
    return true;
  }));
  return { fit, under };
}

function isInside(element: LookElement, around: LookElement): boolean {
  for (let at: LookElement | null = element; at; at = at.parent) if (at === around) return true;
  return false;
}

const CONTROLS = /^(?:button|a|input|select|textarea|summary)$/;
const PRESSED = ['onClick', 'onPointerDown', 'onMouseDown', 'onTouchStart', 'href'];

/** Whether an element is something to press or type in, or holds that. A component is, when it is given what to do. */
function holdsControl(element: LookElement): boolean {
  const { source, tag, file } = element;
  if (source) {
    if (tag && CONTROLS.test(tag)) return true;
    if (PRESSED.some((name) => attributeOf(source.node, name))) return true;
    // `<DeleteButton>`, `<MenuTrigger>`: its name is all that can be seen of it from here
    if (tag === null && /(?:Button|Link|Trigger|Close|Action|Checkbox|Switch|Toggle|Input|Select|Slider)s?$/.test(source.name)) return true;
  }
  return file?.childrenOf(element).some((slot) => slot.element && holdsControl(slot.element)) ?? false;
}
