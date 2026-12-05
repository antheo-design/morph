import type { ElementNode } from '../../ir/model.js';

/** The directive's class name, as a component's `imports` list it. */
export const CONTROLLED = 'Controlled';

/** The directive's file, written once per conversion and imported by every component with a controlled field. */
export const CONTROLLED_FILE = `import { afterEveryRender, Directive, ElementRef, inject, input } from '@angular/core';

/**
 * React's controlled field (\`value={draft}\`): after every render, and so after every event whatever it changed, the
 * field shows the value the component holds, as React puts it back. Angular's own \`[value]\` writes only when the bound
 * value changes, so a field typed into and then cleared before the next check would keep its text.
 */
@Directive({ selector: '[controlled]' })
export class Controlled {
  readonly value = input<string | number | null | undefined>();
  private readonly element = inject<ElementRef<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>>(ElementRef).nativeElement;

  constructor() {
    afterEveryRender({
      write: () => {
        const value = this.value();
        const text = value == null ? '' : String(value);
        if (this.element.value !== text) this.element.value = text;
      },
    });
  }
}
`;

/** Whether an element is a field React controls: an input (not a box or a radio), a textarea or a select whose value is bound. */
export function isControlledField(n: ElementNode): boolean {
  if (n.component || !/^(input|textarea|select)$/.test(n.tag)) return false;
  const type = n.attrs.find((a) => a.kind === 'static' && a.name === 'type');
  if (type?.kind === 'static' && /^(checkbox|radio|file)$/.test(type.value)) return false;
  if (n.attrs.some((a) => (a.kind === 'bool' && a.name === 'multiple'))) return false;
  return n.attrs.some((a) => a.kind === 'expr' && a.name === 'value');
}
