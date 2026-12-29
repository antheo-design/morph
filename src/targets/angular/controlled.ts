import type { ElementNode } from '../../ir/model.js';
import { PUT_BACK_SOURCE } from '../shared/field-helpers.js';
import { heldOf } from '../shared/fields.js';

/** The directive's class name, as a component's `imports` list it. */
export const CONTROLLED = 'Controlled';
export const DEFAULT_VALUE = 'DefaultValue';
/** The function a component calls whose own host element is the field: a host's attributes cannot carry the directive. */
export const CONTROL_FIELD = 'controlField';

/** The directive's file, written once per conversion and imported by every component with a controlled field. */
export const CONTROLLED_FILE = `import { afterEveryRender, Directive, ElementRef, inject, input } from '@angular/core';

${PUT_BACK_SOURCE}
/** Has the field this is called for (a directive's or a component's own element) show what is held, after every render. */
export function controlField(held: () => Held): void {
  const element = inject<ElementRef<Field>>(ElementRef).nativeElement;
  afterEveryRender({
    write: () => {
      const { value, checked } = held();
      // (the value of a box is what a form sends for it)
      if (isTick(element) && value != null && element.value !== String(value)) element.value = String(value);
      show(element, { value, checked });
    },
  });
}

/**
 * React's controlled field (\`value={draft}\`, \`checked={on}\`): after every render, and so after every event whatever it
 * changed, the field shows the value the component holds, as React puts it back. Angular's own \`[value]\` and \`[checked]\`
 * write only when the bound value changes, so a field typed into and then cleared before the next check would keep its text.
 * A field that is given no value is left alone.
 */
@Directive({ selector: '[controlled]' })
export class Controlled {
  readonly value = input<string | number | null | undefined>();
  readonly checked = input<boolean | null | undefined>();

  constructor() {
    controlField(() => ({ value: this.value(), checked: this.checked() }));
  }
}
`;

/** The directives for a field that only starts on a value. */
export const DEFAULT_VALUE_FILE = `import { afterNextRender, Directive, ElementRef, inject, Injector, input, type OnChanges } from '@angular/core';

/**
 * React's \`defaultValue\` and \`defaultChecked\`: a field starts on them and is the person's from then on, whatever else
 * changes on the page. A form that is reset goes back to them.
 */
@Directive({ selector: 'input[defaultValue], input[defaultChecked], textarea[defaultValue], select[defaultValue]' })
export class DefaultValue implements OnChanges {
  readonly defaultValue = input<unknown>();
  readonly defaultChecked = input<unknown>();
  private readonly element = inject<ElementRef<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private started = false;

  ngOnChanges(): void {
    const [element, starts] = [this.element, !this.started];
    this.started = true;
    if ('options' in element) {
      // the options are there once the first render is done
      if (starts) afterNextRender({ write: () => this.choose(element) }, { injector: this.injector });
      return;
    }
    const value = this.defaultValue();
    if (value !== undefined || !('checked' in element)) {
      const text = value == null ? '' : String(value);
      if (starts && element.defaultValue !== text) element.value = text;
      element.defaultValue = text;
    }
    if ('checked' in element && this.defaultChecked() !== undefined) {
      const checked = !!this.defaultChecked();
      if (starts && element.defaultChecked !== checked) element.checked = checked;
      element.defaultChecked = checked;
    }
  }

  private choose(select: HTMLSelectElement): void {
    const value = this.defaultValue();
    if (value == null) return;
    const start = (Array.isArray(value) ? value : [value]).map(String);
    for (const option of Array.from(select.options)) if (start.includes(option.value)) option.selected = option.defaultSelected = true;
  }
}
`;

/** Whether an element is a field React controls whose value may have to be put back (targets/shared/fields). */
export function isControlledField(n: ElementNode): boolean {
  if (n.attrs.some((a) => (a.kind === 'bool' && a.name === 'multiple'))) return false;
  const type = n.attrs.find((a) => a.kind === 'static' && a.name === 'type');
  // (a text field always: one typed into and cleared again before the next check has the value Angular wrote last)
  if (!n.component && /^(input|textarea|select)$/.test(n.tag) && !(type?.kind === 'static' && /^(checkbox|radio|file)$/.test(type.value))) {
    return n.attrs.some((a) => a.kind === 'expr' && a.name === 'value' && !a.starts);
  }
  return heldOf(n)?.name === 'checked';
}
