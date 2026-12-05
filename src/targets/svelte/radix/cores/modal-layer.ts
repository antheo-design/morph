/**
 * What Radix's modal dialog content does while it is mounted, as plain TypeScript with no framework (read from the
 * installed `@radix-ui/react-focus-scope`, `react-dismissable-layer`, `react-focus-guards`, `react-dialog` and
 * `aria-hidden`): written into the output by the Svelte and Angular alert-dialog cores, once per conversion that uses
 * the package. FocusScope (loop, trapped while open): the mount autofocus event, focus kept inside, Tab and Shift+Tab
 * looping between the first and last tabbable elements, the unmount autofocus event on the next task. DismissableLayer:
 * Escape (a capturing keydown on the document) and the body's pointer events turned off while open. FocusGuards: two
 * focusable spans at the body's edges. hideOthers: aria-hidden on the body's other children. RemoveScroll: the body's
 * scroll locked while the overlay is mounted.
 */
export const MODAL_LAYER_SOURCE = `const AUTOFOCUS_ON_MOUNT = 'focusScope.autoFocusOnMount';
const AUTOFOCUS_ON_UNMOUNT = 'focusScope.autoFocusOnUnmount';

/** What the framework gives the layer: the content element and Radix's callbacks, composed with the caller's. */
export interface ModalLayerHost {
  readonly container: HTMLElement;
  mountAutoFocus(event: Event): void;
  unmountAutoFocus(event: Event): void;
  escapeKeyDown(event: KeyboardEvent): void;
}

let guards: { start: HTMLSpanElement; end: HTMLSpanElement } | null = null;
let guardCount = 0;
let pointerLayers = 0;
let originalPointerEvents = '';

function createGuard(): HTMLSpanElement {
  const element = document.createElement('span');
  element.setAttribute('data-radix-focus-guard', '');
  element.tabIndex = 0;
  element.style.outline = 'none';
  element.style.opacity = '0';
  element.style.position = 'fixed';
  element.style.pointerEvents = 'none';
  return element;
}

function focusElement(element: HTMLElement | null | undefined, select = false): void {
  if (!element) return;
  const previous = document.activeElement;
  element.focus({ preventScroll: true });
  if (select && element !== previous && element instanceof HTMLInputElement) element.select();
}

function tabbables(container: HTMLElement): HTMLElement[] {
  const nodes: HTMLElement[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) => {
      if (!(node instanceof HTMLElement)) return NodeFilter.FILTER_SKIP;
      const hiddenInput = node instanceof HTMLInputElement && node.type === 'hidden';
      const disabled = 'disabled' in node && node.disabled === true;
      if (disabled || node.hidden || hiddenInput) return NodeFilter.FILTER_SKIP;
      return node.tabIndex >= 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  while (walker.nextNode()) if (walker.currentNode instanceof HTMLElement) nodes.push(walker.currentNode);
  return nodes;
}

function visible(elements: HTMLElement[], container: HTMLElement): HTMLElement | undefined {
  const check = typeof container.checkVisibility === 'function' && container.checkVisibility({ checkVisibilityCSS: true });
  for (const element of elements) {
    if (check ? element.checkVisibility({ checkVisibilityCSS: true }) : !hidden(element, container)) return element;
  }
  return undefined;
}

function hidden(node: HTMLElement, upTo: HTMLElement): boolean {
  if (getComputedStyle(node).visibility === 'hidden') return true;
  let current: HTMLElement | null = node;
  while (current) {
    if (current === upTo) return false;
    if (getComputedStyle(current).display === 'none') return true;
    current = current.parentElement;
  }
  return false;
}

export class RadixModalLayer {
  private trapped = false;
  private lastFocused: HTMLElement | null = null;
  private previous: Element | null = null;
  private observer: MutationObserver | null = null;
  private hiddenOthers: HTMLElement[] = [];
  private mounted = false;

  constructor(private readonly host: ModalLayerHost) {}

  private readonly onFocusIn = (event: FocusEvent): void => {
    const target = event.target;
    if (target instanceof HTMLElement && this.host.container.contains(target)) this.lastFocused = target;
    else focusElement(this.lastFocused, true);
  };

  private readonly onFocusOut = (event: FocusEvent): void => {
    const related = event.relatedTarget;
    if (related === null) return;
    if (!(related instanceof Node) || !this.host.container.contains(related)) focusElement(this.lastFocused, true);
  };

  private readonly onMutations = (mutations: MutationRecord[]): void => {
    if (document.activeElement !== document.body) return;
    for (const mutation of mutations) if (mutation.removedNodes.length > 0) focusElement(this.host.container);
  };

  private readonly onEscape = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') this.host.escapeKeyDown(event);
  };

  /** The content mounted: Radix's layer, focus scope, guards and hidden siblings start; \`open\` traps focus. */
  mount(open: boolean): void {
    if (this.mounted) return;
    this.mounted = true;
    const container = this.host.container;
    document.addEventListener('keydown', this.onEscape, { capture: true });
    this.setTrapped(open);
    this.previous = document.activeElement;
    if (!container.contains(this.previous)) {
      const event = new CustomEvent(AUTOFOCUS_ON_MOUNT, { bubbles: false, cancelable: true });
      const listener = (e: Event): void => this.host.mountAutoFocus(e);
      container.addEventListener(AUTOFOCUS_ON_MOUNT, listener);
      container.dispatchEvent(event);
      container.removeEventListener(AUTOFOCUS_ON_MOUNT, listener);
      if (!event.defaultPrevented) {
        const before = document.activeElement;
        for (const candidate of tabbables(container).filter((el) => el.tagName !== 'A')) {
          focusElement(candidate, true);
          if (document.activeElement !== before) break;
        }
        if (document.activeElement === this.previous) focusElement(container);
      }
    }
    if (!guards) guards = { start: createGuard(), end: createGuard() };
    if (document.body.firstElementChild !== guards.start) document.body.insertAdjacentElement('afterbegin', guards.start);
    if (document.body.lastElementChild !== guards.end) document.body.insertAdjacentElement('beforeend', guards.end);
    guardCount++;
    // aria-hidden on what else the body holds (live regions and what holds the content stay)
    for (const child of Array.from(document.body.children)) {
      if (!(child instanceof HTMLElement) || child.contains(container) || child === guards.start || child === guards.end) continue;
      if (child.hasAttribute('aria-live') || child.tagName === 'SCRIPT' || child.getAttribute('aria-hidden') === 'true') continue;
      child.setAttribute('aria-hidden', 'true');
      child.setAttribute('data-aria-hidden', 'true');
      this.hiddenOthers.push(child);
    }
  }

  /** Radix traps focus and turns the body's pointer events off while the dialog is open (not while it animates out). */
  setTrapped(open: boolean): void {
    if (open === this.trapped || !this.mounted) return;
    this.trapped = open;
    if (open) {
      document.addEventListener('focusin', this.onFocusIn);
      document.addEventListener('focusout', this.onFocusOut);
      this.observer = new MutationObserver(this.onMutations);
      this.observer.observe(this.host.container, { childList: true, subtree: true });
      if (pointerLayers === 0) {
        originalPointerEvents = document.body.style.pointerEvents;
        document.body.style.pointerEvents = 'none';
      }
      pointerLayers++;
    } else {
      document.removeEventListener('focusin', this.onFocusIn);
      document.removeEventListener('focusout', this.onFocusOut);
      this.observer?.disconnect();
      this.observer = null;
      pointerLayers = Math.max(0, pointerLayers - 1);
      if (pointerLayers === 0) document.body.style.pointerEvents = originalPointerEvents;
    }
  }

  /** Whether the body's pointer events are off for this layer (the content then takes them: pointer-events auto). */
  get disablesOutside(): boolean {
    return this.trapped;
  }

  /** The content's keydown (after the caller's own): Tab and Shift+Tab loop between its first and last tabbables. */
  keydown(event: KeyboardEvent): void {
    const tab = event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey;
    const focused = document.activeElement;
    if (!tab || !focused) return;
    const container = this.host.container;
    const candidates = tabbables(container);
    const first = visible(candidates, container);
    const last = visible([...candidates].reverse(), container);
    if (!first || !last) {
      if (focused === container) event.preventDefault();
    } else if (!event.shiftKey && focused === last) {
      event.preventDefault();
      focusElement(first, true);
    } else if (event.shiftKey && focused === first) {
      event.preventDefault();
      focusElement(last, true);
    }
  }

  /** The content left the page: everything stops, and focus returns on the next task (Radix's unmount autofocus). */
  unmount(): void {
    if (!this.mounted) return;
    this.setTrapped(false);
    this.mounted = false;
    document.removeEventListener('keydown', this.onEscape, { capture: true });
    for (const child of this.hiddenOthers) {
      child.removeAttribute('aria-hidden');
      child.removeAttribute('data-aria-hidden');
    }
    this.hiddenOthers = [];
    if (guardCount === 1) {
      guards?.start.remove();
      guards?.end.remove();
      guards = null;
    }
    guardCount = Math.max(0, guardCount - 1);
    const container = this.host.container;
    const previous = this.previous;
    setTimeout(() => {
      const event = new CustomEvent(AUTOFOCUS_ON_UNMOUNT, { bubbles: false, cancelable: true });
      const listener = (e: Event): void => this.host.unmountAutoFocus(e);
      container.addEventListener(AUTOFOCUS_ON_UNMOUNT, listener);
      container.dispatchEvent(event);
      container.removeEventListener(AUTOFOCUS_ON_UNMOUNT, listener);
      if (!event.defaultPrevented) focusElement(previous instanceof HTMLElement ? previous : document.body, true);
    }, 0);
  }
}

let scrollLocks = 0;
let originalOverflow = '';

/** Radix's RemoveScroll while an overlay is mounted: the body does not scroll (data-scroll-locked, as Radix marks it). */
export function lockScroll(): () => void {
  if (scrollLocks === 0) {
    originalOverflow = document.body.style.overflow;
    document.body.setAttribute('data-scroll-locked', '1');
    document.body.style.overflow = 'hidden';
  }
  scrollLocks++;
  return () => {
    scrollLocks = Math.max(0, scrollLocks - 1);
    if (scrollLocks > 0) return;
    document.body.removeAttribute('data-scroll-locked');
    document.body.style.overflow = originalOverflow;
  };
}
`;
