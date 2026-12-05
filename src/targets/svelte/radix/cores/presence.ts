/**
 * Radix's Presence (`@radix-ui/react-presence`, read from its installed source), as plain TypeScript with no framework:
 * the state machine that keeps a part mounted while its exit animation runs. Written into the output by the Svelte and
 * the Angular cores that need it (collapsible, alert-dialog), once per conversion.
 *
 * Radix: `mounted` --UNMOUNT--> `unmounted`, `mounted` --ANIMATION_OUT--> `unmountSuspended`, `unmountSuspended`
 * --MOUNT--> `mounted` / --ANIMATION_END--> `unmounted`, `unmounted` --MOUNT--> `mounted`. When `present` turns false:
 * no animation (`animation-name: none`) or a `display: none` node unmounts at once; an animation name other than the one
 * the node mounted with (the exit animation the closed state's classes start) suspends the unmount until that animation
 * ends or is cancelled; anything else unmounts.
 */
export const PRESENCE_SOURCE = `/**
 * Radix's Presence as plain TypeScript: a part stays mounted while its exit animation runs. \`update(present)\` after the
 * element shows the new state; \`attach(node)\` when the element mounts (null when it leaves); \`destroy()\` on unmount.
 */
export class RadixPresence {
  private state: 'mounted' | 'unmountSuspended' | 'unmounted';
  private node: HTMLElement | null = null;
  private styles: CSSStyleDeclaration | null = null;
  private prevPresent: boolean;
  private prevAnimationName = 'none';
  private mountAnimationName: string | undefined = undefined;
  private timeout: ReturnType<typeof setTimeout> | undefined = undefined;

  constructor(
    present: boolean,
    private readonly changed: (isPresent: boolean) => void,
  ) {
    this.state = present ? 'mounted' : 'unmounted';
    this.prevPresent = present;
  }

  /** Whether the part is mounted (shown, or running its exit animation). */
  get isPresent(): boolean {
    return this.state !== 'unmounted';
  }

  private send(event: 'MOUNT' | 'UNMOUNT' | 'ANIMATION_OUT' | 'ANIMATION_END'): void {
    const before = this.state;
    let next = before;
    if (before === 'mounted' && event === 'UNMOUNT') next = 'unmounted';
    else if (before === 'mounted' && event === 'ANIMATION_OUT') next = 'unmountSuspended';
    else if (before === 'unmountSuspended' && event === 'MOUNT') next = 'mounted';
    else if (before === 'unmountSuspended' && event === 'ANIMATION_END') next = 'unmounted';
    else if (before === 'unmounted' && event === 'MOUNT') next = 'mounted';
    if (next === before) return;
    this.state = next;
    if (next === 'mounted') {
      this.prevAnimationName = this.mountAnimationName ?? animationName(this.styles);
      this.mountAnimationName = undefined;
    } else this.prevAnimationName = 'none';
    if ((before === 'unmounted') !== (next === 'unmounted')) this.changed(this.isPresent);
  }

  /** The present prop changed (or may have): called after the element shows the new state. */
  update(present: boolean): void {
    const wasPresent = this.prevPresent;
    if (wasPresent === present) return;
    const current = animationName(this.styles);
    this.prevPresent = present;
    if (present) {
      this.mountAnimationName = current;
      this.send('MOUNT');
    } else if (current === 'none' || this.styles?.display === 'none') this.send('UNMOUNT');
    else if (wasPresent && this.prevAnimationName !== current) this.send('ANIMATION_OUT');
    else this.send('UNMOUNT');
  }

  private readonly onStart = (event: AnimationEvent): void => {
    if (event.target === this.node) this.prevAnimationName = animationName(this.styles);
  };

  private readonly onEnd = (event: AnimationEvent): void => {
    const node = this.node;
    if (!node || event.target !== node || !animationName(this.styles).includes(CSS.escape(event.animationName))) return;
    this.send('ANIMATION_END');
    if (this.prevPresent) return;
    // Radix holds the last frame until the node is gone, so it does not flash back to its resting style
    const fill = node.style.animationFillMode;
    node.style.animationFillMode = 'forwards';
    clearTimeout(this.timeout);
    this.timeout = setTimeout(() => {
      if (node.style.animationFillMode === 'forwards') node.style.animationFillMode = fill;
    });
  };

  /** The element mounted (or left: null). */
  attach(node: HTMLElement | null): void {
    if (node === this.node) return;
    this.detach();
    this.node = node;
    if (!node) {
      this.styles = null;
      this.send('ANIMATION_END');
      return;
    }
    this.styles = getComputedStyle(node);
    this.mountAnimationName = animationName(this.styles);
    if (this.state === 'mounted') {
      this.prevAnimationName = this.mountAnimationName;
      this.mountAnimationName = undefined;
    }
    node.addEventListener('animationstart', this.onStart);
    node.addEventListener('animationcancel', this.onEnd);
    node.addEventListener('animationend', this.onEnd);
  }

  private detach(): void {
    clearTimeout(this.timeout);
    this.timeout = undefined;
    const node = this.node;
    if (!node) return;
    node.removeEventListener('animationstart', this.onStart);
    node.removeEventListener('animationcancel', this.onEnd);
    node.removeEventListener('animationend', this.onEnd);
  }

  /** The part is gone: no listener or timer is left. */
  destroy(): void {
    this.detach();
    this.node = null;
    this.styles = null;
  }
}

function animationName(styles: CSSStyleDeclaration | null): string {
  return styles?.animationName || 'none';
}
`;
