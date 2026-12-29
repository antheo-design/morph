import type { AST } from 'svelte/compiler';
import * as t from '@babel/types';
import { repeatsCorners } from '../../form/live/corners.js';
import type { Piece } from '../../form/live/style.js';
import { copy } from '../../form/rename.js';
import { sameCode } from '../../form/same.js';
import { unwrap } from '../../form/scope.js';
import type { Written } from './element.js';
import type { SvelteNode } from './nodes.js';

/** The nearest block around a point of the template: an exit in it keeps what the block takes away on the page. */
export interface Leaving {
  /** something in it waits for the block, or plays when the block is made: the block is an AnimatePresence */
  needed: boolean;
  /** `AnimatePresence initial={false}`, and `mode="wait"` */
  skip: boolean;
  wait: boolean;
  /** the elements and components in it that play their start as soon as they are there */
  starting: SvelteNode[];
  around: Leaving | null;
}

/** What the elements of a component that stand in no block of it ask of the block the component is used in. */
export type Asked = Pick<Leaving, 'needed' | 'skip' | 'wait'> & { starts: boolean };

/** What the motion helper calls the props that say how AnimatePresence holds an element back. */
const [SKIP, WAIT] = ['skipInitial', 'waitForExit'];

const isFalse = (node: t.Node | null | undefined): boolean => t.isBooleanLiteral(node, { value: false });

/**
 * What the helpers Morph writes are told on one element, `use:motionAction`, `use:motionLayout`, `use:motionDrag`,
 * `in:motionEnter` and `out:motionExit`. Together they are the props of one Framer Motion element, so what they say has to
 * fit together, and what does not is reported: the form has one place for each prop.
 */
export class OwnMotion {
  private readonly helpers = new Map<string, Map<string, t.ObjectProperty>>();
  private enters: AST.TransitionDirective | null = null;
  private exits: AST.TransitionDirective | null = null;

  constructor(private readonly w: Written) {}

  /** One prop a helper is given, by the name it has there. */
  prop(helper: string, name: string, node: t.ObjectProperty, at: AST.UseDirective): void {
    const { w } = this;
    const { view, around, motion } = w;
    const mine = this.helpers.get(helper) ?? new Map<string, t.ObjectProperty>();
    this.helpers.set(helper, mine);
    mine.set(name, node);
    if (name === SKIP || name === WAIT || name === 'corrected') return;
    if (name === 'values') return view.report.loseAll('svelte-motion-values', 'Values that move by themselves are bound to the style here, which this reader has no reading for.', node);
    // the helpers are given the same transition, which `settle` looks at
    if (motion.props.some((m) => m.name === name)) return view.report.leftOut(node.value);
    motion.props.push({ name, value: view.rewrite(copy(node.value) as t.Expression, around), ...w.after(), at: view.at(at as SvelteNode) });
  }

  plays(a: AST.TransitionDirective): void {
    if (a.intro) this.enters = a;
    if (a.outro) this.exits = a;
  }

  /** Looks at everything together, once the whole tag is read. `styles` is what the element's style says. */
  settle(styles: readonly Piece[]): void {
    if (!this.helpers.size && !this.enters && !this.exits) return;
    this.oneTransition();
    this.sameCorners(styles);
    this.presence();
  }

  private lose(code: string, message: string, node: t.Node | SvelteNode = this.w.el as SvelteNode): void {
    this.w.view.report.loseAll(code, message, node);
  }

  /** Whether the helper is told a switch is on; null, and reported, where that is worked out while the page runs. */
  private isOn(name: string): boolean | null {
    const given = this.helpers.get('motionAction')?.get(name);
    if (!given) return false;
    const value = unwrap(given.value as t.Expression);
    if (t.isBooleanLiteral(value)) return this.w.view.report.leftOut(given.value), value.value;
    this.lose('svelte-motion-props', `${name} is worked out here, so whether the element is held back cannot be told.`, given);
    return null;
  }

  /** Framer Motion has one transition for the values of an element and for its layout. */
  private oneTransition(): void {
    const [values, layout] = ['motionAction', 'motionLayout'].map((h) => this.helpers.get(h));
    if (!values || !layout) return;
    const [a, b] = [values.get('transition'), layout.get('transition')];
    if (a || b ? !a || !b || !sameCode(a.value as t.Expression, b.value as t.Expression) : false) {
      this.lose('svelte-motion-transition', 'The two helpers on this element are given different transitions, and an element of Framer Motion has one.', (b ?? a)!);
    }
  }

  /** The form has these values once, in the style. */
  private sameCorners(styles: readonly Piece[]): void {
    const layout = this.helpers.get('motionLayout');
    if (!layout) return;
    const { view, around } = this.w;
    const corrected = layout.get('corrected');
    if (!repeatsCorners(styles, corrected ? view.rewrite(copy(corrected.value as t.Expression), around) : null)) {
      return this.lose('svelte-motion-corrected', 'The layout animation is told other corners or shadows than the style of the element has, and the form has one place for them.', corrected);
    }
    if (corrected) view.report.leftOut(corrected.value);
  }

  /**
   * How the element comes and goes. The helper starts an element that is held back (`skipInitial`) where its animation
   * ends, and `in:motionEnter` plays the start of one that is added later. Only both together are what a child of
   * AnimatePresence does; without the second one the element never plays its start, which is `initial={false}`. In the same
   * way `exit` is only played by `out:motionExit`.
   */
  private presence(): void {
    const { motion, view, around, el } = this.w;
    const { leaving } = around;
    const [skip, wait] = [this.isOn(SKIP), this.isOn(WAIT)];
    if (skip === null || wait === null) return;
    const start = motion.props.find((p) => p.name === 'initial');
    if (this.enters && !skip && !wait) this.lose('svelte-motion-start', 'in:motionEnter plays the start of an element that is held back, and nothing holds this one back, so it would play twice.', this.enters as SvelteNode);
    if (this.helpers.get('motionAction')?.has('exit') && !this.exits) this.lose('svelte-motion-exit', 'The helper is told an exit, and there is no out:motionExit that plays it, so the element goes at once.');
    if (wait && !this.enters) this.lose('svelte-motion-start', 'The element waits for others to leave, and there is no in:motionEnter that plays its start then.');
    if (skip && !this.enters) {
      const given = this.helpers.get('motionAction')?.get('initial');
      if (given) view.report.leftOut(given.value);
      if (start) start.value = t.booleanLiteral(false);
      else motion.props.push({ name: 'initial', value: t.booleanLiteral(false), ...this.w.after(), at: view.at(el as SvelteNode) });
    }
    const starts = !!start && !isFalse(start.value) && !skip;
    if (leaving) return ask(leaving, { needed: !!(this.enters || this.exits), skip: skip && !!this.enters, wait, starts }, el as SvelteNode);
    if (skip && this.enters) view.report.trust('svelte-motion-start', 'This element starts where its animation ends, as a child of AnimatePresence with initial={false} does. Whoever shows the component is taken to have it in such a block.', el as SvelteNode);
  }
}

/** Writes down what an element or a component in a block needs of it. */
export function ask(leaving: Leaving, { needed, skip, wait, starts }: Asked, at: SvelteNode): void {
  leaving.needed ||= needed;
  leaving.skip ||= skip;
  leaving.wait ||= wait;
  if (starts) leaving.starting.push(at);
}

/**
 * What an AnimatePresence would do otherwise than these elements: with initial={false} it holds back the start of
 * everything in it. Gives the elements the block has nothing to say about, which count for the block around it.
 */
export function heldBack(leaving: Leaving, lose: (code: string, message: string, at: SvelteNode) => void): void {
  if (!leaving.needed) leaving.around?.starting.push(...leaving.starting);
  else if (leaving.skip) for (const at of leaving.starting) lose('svelte-motion-start', 'This one plays its start at once, in a block whose others start where their animation ends. In Framer Motion one AnimatePresence says that for everything in it.', at);
}
