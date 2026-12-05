/**
 * Radix AlertDialog as standalone Angular directives, over the framework-free presence.ts and modal-layer.ts (written
 * beside it). Root (no element: an `<ng-container>` or a wrapper's `display: contents` host) holds `open` (Radix's
 * useControllableState); Trigger, Title, Description, Action and Cancel sit on Radix's elements; Portal is the
 * structural directive of an `<ng-template>`: while the dialog is open, and until the exit animations of the parts it
 * holds have ended (Radix's Presence on each), it renders its view and moves the view's nodes into `document.body`.
 * Overlay and Content are told when they are shown, when they close and when they leave; the Content then runs Radix's
 * modal layer (focus on Cancel, Tab looping, focus kept inside, Escape, the body's pointer events, the focus guards,
 * aria-hidden on the rest of the body, focus back on the Trigger after it leaves). The parts find their Root through
 * Angular's injector. Children projected into the Portal are made once by the template that declares them, so they
 * keep their state between openings, where Radix makes them again (said where the Portal holds projected content).
 */
export const NG_ALERT_DIALOG_SOURCE = `import { Directive, ElementRef, EmbeddedViewRef, Injector, TemplateRef, ViewContainerRef, afterNextRender, computed, effect, inject, input, output, signal, untracked, type OnDestroy, type OnInit } from '@angular/core';
import { RadixPresence } from './presence';
import { RadixModalLayer, lockScroll } from './modal-layer';

/** A part a Portal shows and hides (Overlay, Content). */
interface PortalledPart {
  show(): void;
  hide(done: () => void): void;
  reopen(): void;
  gone(): void;
}

let ids = 0;

@Directive({ selector: '[morphAlertDialogRoot]', exportAs: 'morphAlertDialogRoot' })
export class MorphAlertDialogRoot implements OnInit {
  readonly open = input<boolean | undefined>(undefined);
  readonly defaultOpen = input<boolean | undefined>(undefined);
  readonly onOpenChange = output<boolean>();
  private readonly own = signal(false);
  /** whether the dialog is open: the given open, else its own (Radix's useControllableState) */
  readonly isOpen = computed(() => this.open() ?? this.own());
  private readonly id = 'radix-morph-' + ++ids;
  readonly contentId = this.id + '-content';
  readonly titleId = this.id + '-title';
  readonly descriptionId = this.id + '-description';
  readonly titles = signal(0);
  readonly descriptions = signal(0);
  trigger: HTMLElement | null = null;
  cancel: HTMLElement | null = null;
  readonly parts = new Set<PortalledPart>();

  ngOnInit(): void {
    // the default is read once
    this.own.set(this.defaultOpen() ?? false);
  }

  setOpen(next: boolean): void {
    const given = this.open();
    if (given !== undefined) {
      if (next !== given) this.onOpenChange.emit(next);
      return;
    }
    if (next === this.own()) return;
    this.own.set(next);
    this.onOpenChange.emit(next);
  }
}

/** Listens on the element after the template's own listeners, as Radix runs a caller's handler before its own. */
function listenAfter(element: HTMLElement, type: string, listener: (event: Event) => void): () => void {
  element.addEventListener(type, listener);
  return () => element.removeEventListener(type, listener);
}

@Directive({
  selector: '[morphAlertDialogTrigger]',
  host: {
    type: 'button',
    'aria-haspopup': 'dialog',
    '[attr.aria-expanded]': 'root.isOpen()',
    '[attr.aria-controls]': 'root.isOpen() ? root.contentId : null',
    '[attr.data-state]': "root.isOpen() ? 'open' : 'closed'",
  },
})
export class MorphAlertDialogTrigger implements OnInit, OnDestroy {
  protected readonly root = inject(MorphAlertDialogRoot);
  private readonly element: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private stop: (() => void) | null = null;

  ngOnInit(): void {
    this.root.trigger = this.element;
    this.stop = listenAfter(this.element, 'click', (event) => {
      if (!event.defaultPrevented) this.root.setOpen(!this.root.isOpen());
    });
  }

  ngOnDestroy(): void {
    this.stop?.();
    if (this.root.trigger === this.element) this.root.trigger = null;
  }
}

@Directive({ selector: 'ng-template[morphAlertDialogPortal]' })
export class MorphAlertDialogPortal implements OnDestroy {
  private readonly root = inject(MorphAlertDialogRoot);
  private readonly template: TemplateRef<unknown> = inject(TemplateRef);
  private readonly container = inject(ViewContainerRef);
  private readonly injector = inject(Injector);
  private view: EmbeddedViewRef<unknown> | null = null;
  private closing = false;

  constructor() {
    effect(() => {
      const open = this.root.isOpen();
      untracked(() => this.sync(open));
    });
  }

  private sync(open: boolean): void {
    if (open) {
      if (this.view) {
        // opened again while its parts animate out
        this.closing = false;
        for (const part of this.root.parts) part.reopen();
        return;
      }
      const view = this.container.createEmbeddedView(this.template);
      this.view = view;
      view.detectChanges();
      for (const node of view.rootNodes) if (node instanceof Node) document.body.appendChild(node);
      afterNextRender(() => {
        if (this.view === view && !this.closing) for (const part of this.root.parts) part.show();
      }, { injector: this.injector });
      return;
    }
    if (!this.view || this.closing) return;
    this.closing = true;
    const view = this.view;
    // once the closed state is rendered, each part leaves when its exit animation (if any) has ended
    afterNextRender(() => {
      if (this.view !== view || !this.closing) return;
      let pending = this.root.parts.size;
      const done = (): void => {
        pending -= 1;
        if (pending <= 0) this.finish(view);
      };
      if (!pending) this.finish(view);
      for (const part of [...this.root.parts]) part.hide(done);
    }, { injector: this.injector });
  }

  private finish(view: EmbeddedViewRef<unknown>): void {
    if (this.view !== view || !this.closing) return;
    this.closing = false;
    for (const part of this.root.parts) part.gone();
    this.view = null;
    view.destroy();
  }

  ngOnDestroy(): void {
    const view = this.view;
    if (!view) return;
    for (const part of this.root.parts) part.gone();
    this.view = null;
    view.destroy();
  }
}

/** Radix's Presence on a portalled part's element: hide() calls done when it has left (at once, or after its exit animation). */
class PartPresence {
  private presence: RadixPresence | null = null;
  private done: (() => void) | null = null;

  constructor(private readonly element: HTMLElement) {}

  show(): void {
    this.presence?.destroy();
    this.presence = new RadixPresence(true, (present) => {
      if (present || !this.done) return;
      const done = this.done;
      this.done = null;
      done();
    });
    this.presence.attach(this.element);
  }

  hide(done: () => void): void {
    const presence = this.presence;
    if (!presence) {
      done();
      return;
    }
    this.done = done;
    // (an unmount at once calls done from the presence's callback)
    presence.update(false);
    if (!presence.isPresent && this.done) {
      this.done = null;
      done();
    }
  }

  reopen(): void {
    this.done = null;
    this.presence?.update(true);
  }

  gone(): void {
    this.done = null;
    this.presence?.destroy();
    this.presence = null;
  }
}

@Directive({
  selector: '[morphAlertDialogOverlay]',
  host: { '[attr.data-state]': "root.isOpen() ? 'open' : 'closed'", '[style.pointer-events]': "'auto'" },
})
export class MorphAlertDialogOverlay implements PortalledPart, OnDestroy {
  protected readonly root = inject(MorphAlertDialogRoot);
  private readonly presence = new PartPresence(inject<ElementRef<HTMLElement>>(ElementRef).nativeElement);
  private unlock: (() => void) | null = null;

  constructor() {
    this.root.parts.add(this);
  }

  show(): void {
    this.unlock ??= lockScroll();
    this.presence.show();
  }

  hide(done: () => void): void {
    this.presence.hide(done);
  }

  reopen(): void {
    this.presence.reopen();
  }

  gone(): void {
    this.presence.gone();
    this.unlock?.();
    this.unlock = null;
  }

  ngOnDestroy(): void {
    this.gone();
    this.root.parts.delete(this);
  }
}

@Directive({
  selector: '[morphAlertDialogContent]',
  host: {
    tabindex: '-1',
    role: 'alertdialog',
    '[attr.id]': 'root.contentId',
    '[attr.aria-labelledby]': 'root.titles() > 0 ? root.titleId : null',
    '[attr.aria-describedby]': 'root.descriptions() > 0 ? root.descriptionId : null',
    '[attr.data-state]': "root.isOpen() ? 'open' : 'closed'",
    '[style.pointer-events]': "trapped() ? 'auto' : null",
  },
})
export class MorphAlertDialogContent implements PortalledPart, OnDestroy {
  protected readonly root = inject(MorphAlertDialogRoot);
  private readonly element: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly presence = new PartPresence(this.element);
  private layer: RadixModalLayer | null = null;
  private stop: (() => void) | null = null;
  protected readonly trapped = signal(false);

  constructor() {
    this.root.parts.add(this);
    effect(() => {
      const open = this.root.isOpen();
      untracked(() => {
        this.layer?.setTrapped(open);
        this.trapped.set(!!this.layer && open);
      });
    });
  }

  show(): void {
    this.presence.show();
    if (this.layer) return;
    const layer = new RadixModalLayer({
      container: this.element,
      // Radix's AlertDialog: focus on Cancel in place of the first tabbable
      mountAutoFocus: (event) => {
        event.preventDefault();
        this.root.cancel?.focus({ preventScroll: true });
      },
      // a modal dialog: focus back on the Trigger
      unmountAutoFocus: (event) => {
        event.preventDefault();
        this.root.trigger?.focus();
      },
      escapeKeyDown: (event) => {
        event.preventDefault();
        this.root.setOpen(false);
      },
    });
    this.layer = layer;
    layer.mount(this.root.isOpen());
    this.trapped.set(this.root.isOpen());
    this.stop = listenAfter(this.element, 'keydown', (event) => {
      if (event instanceof KeyboardEvent) layer.keydown(event);
    });
  }

  hide(done: () => void): void {
    this.presence.hide(done);
  }

  reopen(): void {
    this.presence.reopen();
  }

  gone(): void {
    this.presence.gone();
    this.stop?.();
    this.stop = null;
    this.layer?.unmount();
    this.layer = null;
    this.trapped.set(false);
  }

  ngOnDestroy(): void {
    this.gone();
    this.root.parts.delete(this);
  }
}

@Directive({ selector: '[morphAlertDialogTitle]', host: { '[attr.id]': 'root.titleId' } })
export class MorphAlertDialogTitle implements OnInit, OnDestroy {
  protected readonly root = inject(MorphAlertDialogRoot);

  ngOnInit(): void {
    this.root.titles.update((n) => n + 1);
  }

  ngOnDestroy(): void {
    this.root.titles.update((n) => n - 1);
  }
}

@Directive({ selector: '[morphAlertDialogDescription]', host: { '[attr.id]': 'root.descriptionId' } })
export class MorphAlertDialogDescription implements OnInit, OnDestroy {
  protected readonly root = inject(MorphAlertDialogRoot);

  ngOnInit(): void {
    this.root.descriptions.update((n) => n + 1);
  }

  ngOnDestroy(): void {
    this.root.descriptions.update((n) => n - 1);
  }
}

@Directive({ selector: '[morphAlertDialogAction]', host: { type: 'button' } })
export class MorphAlertDialogAction implements OnInit, OnDestroy {
  private readonly root = inject(MorphAlertDialogRoot);
  private readonly element: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private stop: (() => void) | null = null;

  ngOnInit(): void {
    this.stop = listenAfter(this.element, 'click', (event) => {
      if (!event.defaultPrevented) this.root.setOpen(false);
    });
  }

  ngOnDestroy(): void {
    this.stop?.();
  }
}

@Directive({ selector: '[morphAlertDialogCancel]', host: { type: 'button' } })
export class MorphAlertDialogCancel implements OnInit, OnDestroy {
  private readonly root = inject(MorphAlertDialogRoot);
  private readonly element: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private stop: (() => void) | null = null;

  ngOnInit(): void {
    this.root.cancel = this.element;
    this.stop = listenAfter(this.element, 'click', (event) => {
      if (!event.defaultPrevented) this.root.setOpen(false);
    });
  }

  ngOnDestroy(): void {
    this.stop?.();
    if (this.root.cancel === this.element) this.root.cancel = null;
  }
}
`;
