/**
 * An element whose tag is only known when the app runs, an ElementType of React's: the name of any element, or a
 * component. An Angular template names every tag it writes, so one small directive draws what the value says, around what
 * stands between the tags:
 *
 *     <Tag className="card" {...rest}>{children}</Tag>
 *     <ng-template [drawn]="Tag()" [drawnProps]="{ className: 'card', ...rest() }"><ng-content /></ng-template>
 */

/** The directive's class name, as a component's `imports` list it. */
export const DRAWN = 'Drawn';

/** The directive's file, written once per conversion; it sets the props of an element with `[spreadProps]`. */
export const DRAWN_FILE = `import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import { ApplicationRef, ChangeDetectionStrategy, Component, type ComponentRef, createComponent, Directive, effect, EnvironmentInjector, inject, input, inputBinding, reflectComponentType, TemplateRef, type Type, untracked, ViewContainerRef } from '@angular/core';
import { applyProps, SpreadProps } from './spread-props.directive';

/** What stands between the tags, inside the element that is drawn. */
@Component({
  selector: 'drawn-content',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet],
  template: '<ng-container [ngTemplateOutlet]="content()" />',
})
export class DrawnContent {
  readonly content = input.required<TemplateRef<unknown>>();
}

/** React's \`<Tag {...props}>…</Tag>\`, where Tag is the name of an element or a component. */
@Directive({ selector: 'ng-template[drawn]' })
export class Drawn {
  readonly drawn = input.required<unknown>();
  readonly drawnProps = input<object>({});
  private readonly content = inject<TemplateRef<unknown>>(TemplateRef);
  private readonly place = inject(ViewContainerRef);
  private readonly app = inject(ApplicationRef);
  private readonly document = inject(DOCUMENT);
  private readonly environmentInjector = inject(EnvironmentInjector);

  constructor() {
    effect((onCleanup) => {
      const tag = this.drawn();
      untracked(() => {
        if (typeof tag === 'string') this.place.insert(this.around(this.document.createElement(tag), true).hostView);
        else if (tag) this.component(tag as Type<unknown>, onCleanup);
      });
      onCleanup(() => this.place.clear());
    });
  }

  /** An element with what stands between the tags in it. */
  private around(hostElement: HTMLElement, isDrawn: boolean): ComponentRef<DrawnContent> {
    const made = createComponent(DrawnContent, {
      hostElement,
      environmentInjector: this.environmentInjector,
      elementInjector: this.place.injector,
      bindings: [inputBinding('content', () => this.content)],
      directives: isDrawn ? [{ type: SpreadProps, bindings: [inputBinding('spreadProps', this.drawnProps)] }] : [],
    });
    hostElement.removeAttribute('ng-version');
    return made;
  }

  /** A component, given each prop as the input or the output it is; what it has neither for is among the rest of its props. */
  private component(type: Type<unknown>, onCleanup: (clean: () => void) => void): void {
    const known = reflectComponentType(type);
    // a component that is a drawing itself (an icon) takes what is said of its element
    const isDrawing = !!known?.selector.startsWith('svg[');
    const holder = this.document.createElement('span');
    holder.style.display = 'contents';
    const inside = isDrawing ? null : this.around(holder, false);
    if (inside) this.app.attachView(inside.hostView);
    const made = this.place.createComponent(type, { projectableNodes: inside ? [[holder]] : [] });
    const inputs = new Set(known?.inputs.map((one) => one.templateName));
    const outputs = new Map(known?.outputs.map((one) => [one.templateName, one.propName]));
    for (const [name, member] of outputs) {
      const output = Reflect.get(Object(made.instance), member) as { subscribe(run: (value: unknown) => void): unknown };
      output.subscribe((value) => {
        const handler: unknown = Reflect.get(this.drawnProps(), name);
        if (typeof handler === 'function') handler(value);
      });
    }
    const given = effect(
      (onChange) => {
        const others: Record<string, unknown> = {};
        for (const [name, value] of Object.entries(this.drawnProps())) {
          if (inputs.has(name)) made.setInput(name, value);
          else if (isDrawing && name === 'className') made.setInput('class', value);
          else if (!outputs.has(name)) others[name] = value;
        }
        if (inputs.has('restProps')) made.setInput('restProps', others);
        if (isDrawing) onChange(applyProps(made.location.nativeElement as SVGElement, others, false));
      },
      { injector: this.place.injector },
    );
    onCleanup(() => {
      given.destroy();
      inside?.destroy();
    });
  }
}
`;
