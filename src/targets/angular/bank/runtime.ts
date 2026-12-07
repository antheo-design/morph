/** The directive's class name, as a component's `imports` list it. */
export const MARKUP_NODE = 'MorphNode';

/** The runtime's type of what React renders as `{node}` (not `Node`: the DOM's own type keeps its name). */
export const MARKUP_NODE_TYPE = 'MarkupNode';

/** The runtime file, at the root of the output, written once per conversion (see ../helpers.ts). */
export const MARKUP_NODE_PATH = 'markup-node.directive.ts';

/**
 * The template bank's runtime: markup that lives outside a component's own template (a module's table of icons, a
 * helper that returns markup, markup passed between functions and files) is plain data, `{ bank, name, context }`,
 * where `bank` is a component whose template is only `<ng-template>` blocks. `MorphNode` stamps such a value where
 * React renders `{node}`, with no element of its own; `MarkupBanks` creates each bank once per application, off the
 * page, and destroys it with the application.
 */
// M4: MorphNode.ngOnChanges puts the focus back on a focused element a keyed move took it from, as React's commit does
export const MARKUP_NODE_FILE = `import {
  ChangeDetectionStrategy,
  Component,
  Directive,
  EnvironmentInjector,
  Injectable,
  Injector,
  Input,
  ViewContainerRef,
  createComponent,
  inject,
  viewChild,
  type ComponentRef,
  type EmbeddedViewRef,
  type OnChanges,
  type OnDestroy,
  type Signal,
  type TemplateRef,
  type Type,
} from '@angular/core';

/** A component whose template is only \`<ng-template>\` blocks, each a piece of markup kept outside a component. */
export interface MarkupBank {
  readonly templates: Readonly<Record<string, Signal<TemplateRef<object>>>>;
}

/** A piece of markup as a value: which banked template, with which context, and React's key when it had one. */
export interface Markup<C extends object = object> {
  readonly bank: Type<MarkupBank>;
  readonly name: string;
  readonly context: C;
  readonly key?: string | number;
}

/** What React renders for \`{node}\`: markup, text, a list of nodes, or nothing. */
export type MarkupNode = Markup | string | number | bigint | boolean | null | undefined | readonly MarkupNode[];

export function markup<C extends object>(bank: Type<MarkupBank>, name: string, context: C, key?: string | number): Markup<C> {
  return key === undefined ? { bank, name, context } : { bank, name, context, key };
}

/** React's \`isValidElement\` for these values. */
export function isMarkup(node: unknown): node is Markup {
  return typeof node === 'object' && node !== null && !Array.isArray(node) && 'bank' in node && 'name' in node && 'context' in node;
}

/** Text and numbers in a node: one text node each, as React writes them. */
@Component({
  selector: 'morph-text-bank',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: \`<ng-template #text let-value="value">{{ value }}</ng-template>\`,
})
export class TextBank implements MarkupBank {
  private readonly text = viewChild.required<TemplateRef<object>>('text');
  readonly templates = { text: this.text };
}

/**
 * Every bank of the application, each created on first use, never attached to the page (its host element is not in
 * the document) and never checked again (a bank has no bindings); destroyed with the application's root injector.
 */
@Injectable({ providedIn: 'root' })
export class MarkupBanks implements OnDestroy {
  private readonly injector = inject(EnvironmentInjector);
  private readonly banks = new Map<Type<MarkupBank>, ComponentRef<MarkupBank>>();

  template(bank: Type<MarkupBank>, name: string): TemplateRef<object> {
    let ref = this.banks.get(bank);
    if (!ref) {
      ref = createComponent(bank, { environmentInjector: this.injector });
      // one pass resolves the template queries
      ref.changeDetectorRef.detectChanges();
      this.banks.set(bank, ref);
    }
    const template = ref.instance.templates[name];
    if (!template) throw new Error(\`The markup bank \${bank.name} has no template named \${name}.\`);
    return template();
  }

  ngOnDestroy(): void {
    for (const ref of this.banks.values()) ref.destroy();
    this.banks.clear();
  }
}

interface Shown {
  bank: Type<MarkupBank>;
  name: string;
  key: string | number | undefined;
  view: EmbeddedViewRef<object>;
  context: Record<string, unknown>;
}

/**
 * Renders a node where React renders \`{node}\`, with no element of its own: each piece of markup is an embedded view
 * of its banked template at this anchor. As React reconciles, a view is kept while the same template stays at the same
 * key (or, unkeyed, the same position), and only its context changes; keyed views move instead of being recreated.
 */
@Directive({ selector: 'ng-container[morphNode]' })
export class MorphNode implements OnChanges {
  @Input({ required: true }) morphNode: MarkupNode = null;
  private readonly container = inject(ViewContainerRef);
  // a view of a bank's template finds what the place it is shown is inside (a UI SDK part its Root, a provided
  // value), as React's element finds the context of where it renders; its own template is declared in the bank
  private readonly injector = inject(Injector);
  private readonly banks = inject(MarkupBanks);
  private shown: Shown[] = [];

  ngOnChanges(): void {
    // React's commit puts the focus back on a focused element that the update moved (a keyed view moved below)
    const focused = typeof document === 'undefined' ? null : document.activeElement;
    const items: Markup[] = [];
    const flatten = (node: MarkupNode): void => {
      if (Array.isArray(node)) for (const n of node) flatten(n);
      else if (isMarkup(node)) items.push(node);
      else if (typeof node === 'string' || typeof node === 'number' || typeof node === 'bigint') items.push(markup(TextBank, 'text', { value: node }));
    };
    flatten(this.morphNode);
    const before = this.shown;
    const old = [...before];
    const next: Shown[] = [];
    items.forEach((item, index) => {
      const same = (s: Shown | undefined): s is Shown => s !== undefined && s.bank === item.bank && s.name === item.name && s.key === item.key;
      const kept = item.key === undefined ? (same(before[index]) && old.includes(before[index]) ? before[index] : undefined) : old.find(same);
      if (kept) {
        old.splice(old.indexOf(kept), 1);
        for (const k of Object.keys(kept.context)) if (!(k in item.context)) delete kept.context[k];
        Object.assign(kept.context, item.context);
        if (this.container.indexOf(kept.view) !== index) this.container.move(kept.view, index);
        next.push(kept);
        return;
      }
      const context: Record<string, unknown> = { ...item.context };
      const view = this.container.createEmbeddedView(this.banks.template(item.bank, item.name), context, { index, injector: this.injector });
      next.push({ bank: item.bank, name: item.name, key: item.key, view, context });
    });
    for (const s of old) s.view.destroy();
    this.shown = next;
    if (focused instanceof HTMLElement && focused !== document.activeElement && focused.isConnected) focused.focus();
  }
}
`;
