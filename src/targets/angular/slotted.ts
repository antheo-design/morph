/**
 * Radix's Slot (`asChild`): the attributes of the component's element go to the one element its caller gives it. Angular
 * projects that element with `<ng-content>`, where no template of the component can write on it, so one small directive
 * around it does:
 *
 *     <Slot className="button" {...rest}>{children}</Slot>
 *     <span style="display: contents" [slottedProps]="{ className: 'button', ...rest() }"><ng-content /></span>
 */

/** The directive's class name, as a component's `imports` list it. */
export const SLOTTED = 'SlottedProps';

/** The directive's file, written once per conversion; it sets the props as `[spreadProps]` does. */
export const SLOTTED_FILE = `import { afterEveryRender, afterRenderEffect, Directive, ElementRef, inject, input, signal, untracked } from '@angular/core';
import { applyProps } from './spread-props.directive';

/**
 * Radix's Slot: sets React props on the one element inside. The element's own attributes and styles win, class names are
 * joined, and a handler both have runs the element's first.
 */
@Directive({ selector: '[slottedProps]' })
export class SlottedProps {
  readonly slottedProps = input.required<object>();
  private readonly holder = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  /** another element may be given after a render */
  private readonly given = signal<Element | null>(null);

  constructor() {
    afterEveryRender({ read: () => this.given.set(elementIn(this.holder)) });
    afterRenderEffect((onCleanup) => {
      const props = this.slottedProps();
      const element = this.given() ?? elementIn(this.holder);
      if (element instanceof HTMLElement || element instanceof SVGElement) onCleanup(untracked(() => applyProps(element, withoutOwn(element, props), false)));
    });
  }
}

/** The element that is drawn: a component's own element stands around what it draws. */
function elementIn(holder: Element): Element | null {
  const first = holder.firstElementChild;
  return first instanceof HTMLElement && first.localName.includes('-') && first.style.display === 'contents' ? elementIn(first) : first;
}

/** The props the element does not set itself. */
function withoutOwn(element: HTMLElement | SVGElement, props: object): object {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    if (key === 'style' && value && typeof value === 'object') {
      const dashed = (name: string): string => (name.startsWith('--') ? name : name.replace(/[A-Z]/g, (c) => \`-\${c.toLowerCase()}\`));
      out['style'] = Object.fromEntries(Object.entries(value).filter(([name]) => !element.style.getPropertyValue(dashed(name))));
    } else if (/^on[A-Z]/.test(key) || key === 'className' || key === 'class' || !element.hasAttribute(key === 'htmlFor' ? 'for' : key.toLowerCase())) out[key] = value;
  }
  return out;
}
`;
