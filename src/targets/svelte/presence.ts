import * as t from '@babel/types';
import type { AttrNode, ComponentIR, ElementNode, ModuleIR, TNode } from '../../ir/model.js';
import { isExportedComponent } from '../shared/layout.js';

type PresenceNode = Extract<TNode, { type: 'presence' }>;

/**
 * When a motion element's `exit` plays. React plays it when a child of AnimatePresence leaves, on every motion element
 * inside that child. Svelte plays an `out:` transition when the nearest block around the element (an {#if}, a row of an
 * {#each}, a {#key}) goes; components and snippets are no block (Svelte's transitions are local).
 */
export type ExitPlacement =
  /** the nearest block is a child of AnimatePresence: Svelte plays the exit when React does (`out:`) */
  | { kind: 'presence'; presence: PresenceNode }
  /**
   * no `out:`: an `out:` would play when a block React does not watch goes. `why`: React does play the exit, at a time
   * Svelte cannot (when an AnimatePresence child around that block leaves); without it React never plays it either.
   */
  | { kind: 'never'; why?: string }
  /** an `out:`, which may play at other times than React's exit: `why` says when */
  | { kind: 'differs'; why: string };

/** Where a node sits, walking down from a component's root. */
type Where =
  /** no block and no AnimatePresence above it in its component */
  | { at: 'root' }
  /** a child of AnimatePresence (through fragments only) */
  | { at: 'presence'; presence: PresenceNode }
  /** inside a child of AnimatePresence that never leaves (an element with no block around it) */
  | { at: 'static'; presence: PresenceNode }
  /** inside a block that is a child of AnimatePresence */
  | { at: 'leaving'; presence: PresenceNode }
  /** inside a block that is not a child of AnimatePresence; `presence`: the nearest one above it in the component */
  | { at: 'block'; presence: PresenceNode | null }
  /** markup handed to a component or a portal: it renders wherever that puts it; `presence`: the nearest one above it */
  | { at: 'handed'; to: string; presence: PresenceNode | null };

/** A `{#key}` around a key that never changes is no block: the Svelte emitter prints its children alone. */
export function constantKey(key: t.Expression): boolean {
  return t.isStringLiteral(key) || t.isNumericLiteral(key) || (t.isTemplateLiteral(key) && key.expressions.length === 0);
}

/** The nearest AnimatePresence above a place in its component. */
function presenceAbove(where: Where): PresenceNode | null {
  return where.at === 'root' ? null : where.presence;
}

function enterBlock(where: Where): Where {
  if (where.at === 'presence') return { at: 'leaving', presence: where.presence };
  if (where.at === 'handed') return where;
  return { at: 'block', presence: presenceAbove(where) };
}

function walk(nodes: TNode[], where: Where, visit: (n: ElementNode, where: Where) => void): void {
  for (const n of nodes) {
    switch (n.type) {
      case 'presence':
        walk(n.children, where.at === 'handed' ? { ...where, presence: n } : { at: 'presence', presence: n }, visit);
        break;
      case 'fragment':
        walk(n.children, where, visit);
        break;
      case 'if':
        for (const b of n.branches) walk(b.children, enterBlock(where), visit);
        break;
      case 'for': {
        // a row's key is the {#each} key, not a {#key} of its own
        const only = n.children.length === 1 ? n.children[0] : undefined;
        const rows = !n.key && only?.type === 'keyed' ? only.children : n.children;
        walk(rows, enterBlock(where), visit);
        break;
      }
      case 'keyed':
        walk(n.children, constantKey(n.key) ? where : enterBlock(where), visit);
        break;
      case 'slot':
        // an element the component hands to a render prop (MarkupArg): its snippet holds its own presence
        if (n.markup?.length) walk(n.fallback, where, visit);
        break;
      case 'element': {
        visit(n, where);
        const above = presenceAbove(where);
        const inner: Where = n.portal !== undefined ? { at: 'handed', to: 'a portal', presence: above } : n.component ? { at: 'handed', to: `<${n.tag}>`, presence: above } : where.at === 'presence' ? { at: 'static', presence: where.presence } : where;
        walk(n.children, inner, visit);
        for (const a of n.attrs) if (a.kind === 'slotProp') walk(a.children, { at: 'handed', to: `<${n.tag}>`, presence: above }, visit);
        break;
      }
      default:
        break;
    }
  }
}

/** AnimatePresence's `mode`: `sync` when it has none, null when it is not a string literal. */
function presenceMode(presence: PresenceNode): string | null {
  const mode = presence.attrs.find((a) => 'name' in a && a.name === 'mode');
  return mode?.kind === 'static' ? mode.value : mode?.kind === 'expr' && t.isStringLiteral(mode.expr) ? mode.expr.value : mode ? null : 'sync';
}

/**
 * The elements an AnimatePresence renders at its top, through conditions, lists, keys and fragments; null when it
 * renders anything else there (text, a slot, a component, a portal).
 */
function topElements(nodes: TNode[]): ElementNode[] | null {
  const out: ElementNode[] = [];
  for (const n of nodes) {
    let inner: ElementNode[] | null;
    switch (n.type) {
      case 'element':
        if (n.component || n.portal !== undefined) return null;
        out.push(n);
        continue;
      case 'fragment':
      case 'keyed':
      case 'for':
        inner = topElements(n.children);
        break;
      case 'if':
        inner = [];
        for (const b of n.branches) {
          const branch = topElements(b.children);
          if (!branch) return null;
          inner.push(...branch);
        }
        break;
      default:
        return null;
    }
    if (!inner) return null;
    out.push(...inner);
  }
  return out;
}

/**
 * AnimatePresence `mode="wait"` that Svelte plays exactly: the entering element is hidden (no layout) until the exits of
 * the leaving ones have ended, then plays its initial animation. The motion action finds the leaving elements among its
 * DOM siblings, so this holds where AnimatePresence is all its host element holds, and every element it renders at its
 * top is a motion element (an action that can hold it back). The top elements of each such AnimatePresence.
 */
function exactWaits(mod: ModuleIR): Map<PresenceNode, ElementNode[]> {
  const out = new Map<PresenceNode, ElementNode[]>();
  const visit = (nodes: TNode[], host: boolean): void => {
    for (const n of nodes) {
      switch (n.type) {
        case 'element':
          visit(n.children, !n.component && n.portal === undefined && n.children.length === 1);
          for (const a of n.attrs) if (a.kind === 'slotProp') visit(a.children, false);
          break;
        case 'presence': {
          const top = host && presenceMode(n) === 'wait' ? topElements(n.children) : null;
          // with no exit among them nothing leaves slowly, so nothing waits
          if (top?.length && top.every((e) => e.motion) && top.some((e) => e.motion?.exit)) out.set(n, top);
          visit(n.children, false);
          break;
        }
        case 'if':
          for (const b of n.branches) visit(b.children, false);
          break;
        case 'for':
        case 'fragment':
        case 'keyed':
          visit(n.children, false);
          break;
        case 'slot':
          if (n.markup?.length) visit(n.fallback, false);
          break;
        default:
          break;
      }
    }
  };
  for (const comp of mod.components) visit([comp.template], false);
  return out;
}

/** AnimatePresence props that change when or how its children's exits play, and what Svelte does instead. */
function presenceDiffers(presence: PresenceNode, waits: ReadonlyMap<PresenceNode, ElementNode[]>): string | null {
  const attr = (name: string): AttrNode | undefined => presence.attrs.find((a) => 'name' in a && a.name === name);
  const modeValue = presenceMode(presence);
  if (modeValue === 'wait' && !waits.has(presence)) return 'AnimatePresence mode="wait" holds the entering element back until the exit ends; Svelte shows it while the exit plays, since that AnimatePresence shares its parent element with other content or renders something other than motion elements at its top';
  if (modeValue === 'popLayout') return 'AnimatePresence mode="popLayout" takes the leaving element out of the layout; Svelte leaves it in place while its exit plays';
  if (modeValue !== 'sync' && modeValue !== 'wait') return 'AnimatePresence has a mode Svelte cannot read before it runs; Svelte plays exits as mode="sync" does';
  if (attr('onExitComplete')) return 'AnimatePresence onExitComplete is not called when the exit ends';
  if (attr('custom')) return 'AnimatePresence custom is not passed to the exit';
  return null;
}

interface Sites {
  /** the elements `pick` chose, with where they sit in their component */
  sites: Map<ElementNode, { comp: ComponentIR; where: Where }>;
  /** each component's uses in the module's templates: where they sit */
  uses: Map<string, { comp: ComponentIR; where: Where }[]>;
  /** components rendered other than through a template of the module (fragments, data) */
  elsewhere: Set<string>;
}

function collectSites(mod: ModuleIR, pick: (n: ElementNode) => boolean): Sites {
  const sites = new Map<ElementNode, { comp: ComponentIR; where: Where }>();
  const uses = new Map<string, { comp: ComponentIR; where: Where }[]>();
  const elsewhere = new Set<string>();
  for (const comp of mod.components) {
    walk([comp.template], { at: 'root' }, (n, where) => {
      if (pick(n)) sites.set(n, { comp, where });
      if (n.component) uses.set(n.tag, [...(uses.get(n.tag) ?? []), { comp, where }]);
    });
    for (const f of comp.fragments) {
      walk([f.template], { at: 'handed', to: `the render helper ${f.name}`, presence: null }, (n, where) => {
        if (pick(n)) sites.set(n, { comp, where });
        if (n.component) elsewhere.add(n.tag);
      });
    }
  }
  for (const v of mod.markupValues ?? []) walk([v.template], { at: 'handed', to: 'markup held in data', presence: null }, (n) => n.component && elsewhere.add(n.tag));
  return { sites, uses, elsewhere };
}

/** Where each motion element with `exit` in a module plays it on Svelte. */
export function exitPlacements(mod: ModuleIR): Map<ElementNode, ExitPlacement> {
  const { sites, uses, elsewhere } = collectSites(mod, (n) => !!n.motion?.exit);
  const waits = exactWaits(mod);

  /** Where the root of a component sits, over all the places that render it. */
  const rootOf = (comp: ComponentIR, depth: number): ExitPlacement => {
    if (isExportedComponent(mod, comp)) return { kind: 'differs', why: `${comp.name} is exported: Svelte plays the exit wherever a parent removes ${comp.name}, React only where an AnimatePresence child leaves` };
    const list = uses.get(comp.name) ?? [];
    if (!list.length || elsewhere.has(comp.name) || depth > 8) return { kind: 'differs', why: `the places that render ${comp.name} could not all be followed` };
    const found = list.map((u) => placement(u.comp, u.where, depth + 1));
    const first = found[0];
    if (first && found.every((p) => p.kind === 'presence')) return first;
    if (found.every((p) => p.kind === 'never' && !p.why)) return { kind: 'never' };
    return found.find((p) => p.kind === 'differs') ?? { kind: 'differs', why: `${comp.name} is rendered both where an AnimatePresence child leaves and elsewhere` };
  };

  const placement = (comp: ComponentIR, where: Where, depth: number): ExitPlacement => {
    switch (where.at) {
      case 'leaving': {
        const why = presenceDiffers(where.presence, waits);
        return why ? { kind: 'differs', why } : { kind: 'presence', presence: where.presence };
      }
      case 'presence':
      case 'static':
        return { kind: 'never' };
      case 'handed':
        return { kind: 'differs', why: `it is markup handed to ${where.to}, which may render it inside a block of its own` };
      case 'block': {
        // Svelte plays an `out:` only when its nearest block goes, which React never answers with the exit here
        if (where.presence) return { kind: 'never', why: 'a condition, list or key inside the AnimatePresence child holds it, and Svelte plays an exit only when the nearest of those goes' };
        const root = rootOf(comp, depth);
        if (root.kind === 'never' && !root.why) return root;
        return { kind: 'never', why: `a condition, list or key inside ${comp.name} holds it, and Svelte plays an exit only when the nearest of those goes, never when ${comp.name} itself leaves an AnimatePresence` };
      }
      case 'root':
        return rootOf(comp, depth);
    }
  };

  const out = new Map<ElementNode, ExitPlacement>();
  for (const [n, { comp, where }] of sites) out.set(n, placement(comp, where, 0));
  return out;
}

/** AnimatePresence `initial={false}`: the children present at its first render start at their `animate` values. */
export function skipsInitial(presence: PresenceNode): boolean {
  const initial = presence.attrs.find((a) => 'name' in a && a.name === 'initial');
  return initial?.kind === 'expr' && t.isBooleanLiteral(initial.expr, { value: false });
}

/** A motion element with an initial animation of its own (`initial` that is not `false`). */
function animatesIn(n: ElementNode): boolean {
  return !!n.motion?.initial && !t.isBooleanLiteral(n.motion.initial, { value: false });
}

/**
 * How the enter of a motion element under AnimatePresence plays on Svelte, where AnimatePresence changes it. With
 * `initial={false}` React skips the initial animation of the children present when AnimatePresence first renders, for
 * as long as each stays, and plays it for a child added later. With `mode="wait"` a child added later enters only once
 * the leaving children's exits have ended.
 */
export type EnterPlacement =
  /** a child that never leaves: it is present at the first render, so its initial animation never plays */
  | { kind: 'skip' }
  /**
   * the nearest block around it is a child of AnimatePresence: a local `in:` plays exactly when React's child is added
   * later, since Svelte plays one only when that block is created after the block holding it already rendered. `skip`:
   * the initial animation waits for it (`initial={false}`); `wait`: the element waits for the leaving ones (`mode="wait"`)
   */
  | { kind: 'deferred'; skip: boolean; wait: boolean }
  /** neither: `why` says where it differs */
  | { kind: 'differs'; why: string };

/** The enter of every motion element AnimatePresence `initial={false}` or `mode="wait"` changes, in a module. */
export function enterPlacements(mod: ModuleIR): Map<ElementNode, EnterPlacement> {
  const waits = exactWaits(mod);
  const waitTop = new Set([...waits.values()].flat());
  const { sites, uses, elsewhere } = collectSites(mod, (n) => animatesIn(n) || waitTop.has(n));
  const nested = (holder: string): EnterPlacement => ({
    kind: 'differs',
    why: `a condition, list or key inside ${holder} holds it: React skips its initial animation whenever it appears while that child stays, Svelte plays it`,
  });
  const waiting: EnterPlacement = { kind: 'differs', why: 'it sits inside a child AnimatePresence mode="wait" holds back, and Svelte plays its initial animation while that child waits' };
  /** where the root of a component sits, over all the places that render it; null: under no AnimatePresence initial={false} */
  const rootOf = (comp: ComponentIR, depth: number): EnterPlacement | null => {
    if (depth > 8) return { kind: 'differs', why: `the places that render ${comp.name} could not all be followed` };
    const found = (uses.get(comp.name) ?? []).map((u) => placement(u.comp, u.where, depth + 1, null));
    if (found.every((p) => p === null)) return null;
    if (isExportedComponent(mod, comp) || elsewhere.has(comp.name)) return { kind: 'differs', why: `${comp.name} is also rendered where no AnimatePresence holds it back` };
    const first = found[0];
    if (first && first.kind !== 'differs' && found.every((p) => JSON.stringify(p) === JSON.stringify(first))) return first;
    return found.find((p) => p?.kind === 'differs') ?? { kind: 'differs', why: `${comp.name} is rendered in places where React plays its initial animation at different times` };
  };
  const placement = (comp: ComponentIR, where: Where, depth: number, n: ElementNode | null): EnterPlacement | null => {
    switch (where.at) {
      case 'presence':
      case 'static':
        return skipsInitial(where.presence) ? { kind: 'skip' } : null;
      case 'leaving': {
        const top = waits.get(where.presence);
        // a component's root (n null) is never the top of an exact wait: those are elements of the template
        const wait = !!n && !!top?.includes(n);
        if (top && !wait) return waiting;
        const skip = skipsInitial(where.presence);
        return skip || wait ? { kind: 'deferred', skip, wait } : null;
      }
      case 'block':
        if (where.presence && waits.has(where.presence)) return waiting;
        if (where.presence) return skipsInitial(where.presence) ? nested('the AnimatePresence child') : null;
        return rootOf(comp, depth) ? nested(comp.name) : null;
      case 'handed':
        if (where.presence ? skipsInitial(where.presence) || waits.has(where.presence) : rootOf(comp, depth)) return { kind: 'differs', why: `it is markup handed to ${where.to}, which may render it inside a block of its own` };
        return null;
      case 'root':
        return rootOf(comp, depth);
    }
  };
  const out = new Map<ElementNode, EnterPlacement>();
  for (const [n, { comp, where }] of sites) {
    const p = placement(comp, where, 0, n);
    if (p) out.set(n, p);
  }
  return out;
}

/** Whether any component of a module holds a motion element with an initial animation. */
export function moduleAnimatesIn(mod: ModuleIR): boolean {
  let found = false;
  for (const comp of mod.components) walk([comp.template], { at: 'root' }, (n) => (found ||= animatesIn(n)));
  return found;
}

/**
 * The components among the children of AnimatePresence `initial={false}` that another file declares and that may animate
 * in (`imported(tag)`): their motion elements play their initial animation on Svelte where React skips it.
 */
export function unfollowedEnters(presence: PresenceNode, mod: ModuleIR, imported: (tag: string) => boolean): string[] {
  if (!skipsInitial(presence)) return [];
  const out = new Set<string>();
  walk(presence.children, { at: 'presence', presence }, (n, where) => {
    if (n.component && where.at !== 'handed' && !mod.components.some((c) => c.name === n.tag) && imported(n.tag)) out.add(n.tag);
  });
  return [...out];
}
