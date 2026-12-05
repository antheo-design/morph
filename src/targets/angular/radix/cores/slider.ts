/**
 * Radix Slider as standalone Angular directives, over the framework-free slider-logic.ts (written beside it): Root on
 * Radix's `<span>`, Track and Range on theirs, Thumb on the `<span role="slider">` and ThumbPlace on the positioning
 * `<span>` Radix renders around it (the map's outer element). Each sets Radix's attributes and styles itself through
 * host bindings; Root takes Radix's props as inputs and its callbacks as outputs; the parts find their Root through
 * Angular's injector.
 */
export const NG_SLIDER_SOURCE = `import { Directive, ElementRef, computed, contentChild, inject, input, output, signal, type OnDestroy, type OnInit } from '@angular/core';
import { RadixSliderCore, type SliderSettings } from './slider-logic';

@Directive({
  selector: '[morphSliderRoot]',
  exportAs: 'morphSliderRoot',
  host: {
    '[attr.dir]': "orientationValue() === 'horizontal' ? direction() : (dir() ?? null)",
    '[attr.data-orientation]': 'orientationValue()',
    '[attr.aria-disabled]': 'disabledValue()',
    '[attr.data-disabled]': "disabledValue() ? '' : null",
    '[style.--radix-slider-thumb-transform]': "orientationValue() === 'horizontal' ? 'translateX(-50%)' : 'translateY(50%)'",
    '(keydown)': 'core.keydown($event)',
    '(pointerdown)': 'core.pointerdown($event)',
    '(pointermove)': 'core.pointermove($event)',
    '(pointerup)': 'core.pointerup($event)',
  },
})
export class MorphSliderRoot implements OnInit {
  readonly value = input<number[] | undefined>(undefined);
  readonly defaultValue = input<number[] | undefined>(undefined);
  readonly min = input<number | undefined>(undefined);
  readonly max = input<number | undefined>(undefined);
  readonly step = input<number | undefined>(undefined);
  readonly orientation = input<'horizontal' | 'vertical' | undefined>(undefined);
  readonly disabled = input<boolean | undefined>(undefined);
  readonly minStepsBetweenThumbs = input<number | undefined>(undefined);
  readonly inverted = input<boolean | undefined>(undefined);
  readonly dir = input<'ltr' | 'rtl' | undefined>(undefined);
  readonly onValueChange = output<number[]>();
  readonly onValueCommit = output<number[]>();

  readonly minValue = computed(() => this.min() ?? 0);
  readonly maxValue = computed(() => this.max() ?? 100);
  readonly orientationValue = computed(() => this.orientation() ?? 'horizontal');
  readonly disabledValue = computed(() => this.disabled() ?? false);
  /** Radix's useDirection: the slider's own dir, else ltr (a DirectionProvider is not read on Angular) */
  readonly direction = computed(() => this.dir() || 'ltr');
  private readonly own = signal<number[]>([]);
  readonly values = computed(() => this.value() ?? this.own());
  /** changes when a thumb mounts or leaves (the thumbs' indices are read again) */
  readonly version = signal(0);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly settings = computed<SliderSettings>(() => ({
    value: this.value(),
    min: this.minValue(),
    max: this.maxValue(),
    step: this.step() ?? 1,
    orientation: this.orientationValue(),
    disabled: this.disabledValue(),
    minStepsBetweenThumbs: this.minStepsBetweenThumbs() ?? 0,
    inverted: this.inverted() ?? false,
    dir: this.direction(),
  }));
  readonly core = new RadixSliderCore({
    settings: () => this.settings(),
    own: () => this.own(),
    setOwn: (next) => this.own.set(next),
    valueChange: (next) => this.onValueChange.emit(next),
    valueCommit: (next) => this.onValueCommit.emit(next),
    root: () => this.host.nativeElement,
  });

  ngOnInit(): void {
    // Radix's useControllableState: the default is read once ([min] when none)
    this.own.set(this.defaultValue() ?? [this.minValue()]);
  }
}

@Directive({
  selector: '[morphSliderTrack]',
  host: { '[attr.data-disabled]': "root.disabledValue() ? '' : null", '[attr.data-orientation]': 'root.orientationValue()' },
})
export class MorphSliderTrack {
  protected readonly root = inject(MorphSliderRoot);
}

@Directive({
  selector: '[morphSliderRange]',
  host: {
    '[attr.data-orientation]': 'root.orientationValue()',
    '[attr.data-disabled]': "root.disabledValue() ? '' : null",
    '[style.left]': "edge('left')",
    '[style.right]': "edge('right')",
    '[style.top]': "edge('top')",
    '[style.bottom]': "edge('bottom')",
  },
})
export class MorphSliderRange {
  protected readonly root = inject(MorphSliderRoot);
  private readonly offsets = computed(() => {
    this.root.values();
    this.root.orientationValue();
    this.root.direction();
    this.root.inverted();
    return { edges: this.root.core.edges(), range: this.root.core.range() };
  });

  protected edge(side: string): string | null {
    const { edges, range } = this.offsets();
    return edges.startEdge === side ? range.start + '%' : edges.endEdge === side ? range.end + '%' : null;
  }
}

@Directive({
  selector: '[morphSliderThumb]',
  host: {
    role: 'slider',
    '[attr.aria-label]': 'label()',
    '[attr.aria-valuemin]': 'root.minValue()',
    '[attr.aria-valuenow]': 'value() ?? null',
    '[attr.aria-valuemax]': 'root.maxValue()',
    '[attr.aria-orientation]': 'root.orientationValue()',
    '[attr.data-orientation]': 'root.orientationValue()',
    '[attr.data-disabled]': "root.disabledValue() ? '' : null",
    '[attr.tabindex]': 'root.disabledValue() ? null : 0',
    '[style.display]': "value() === undefined ? 'none' : null",
    '(focus)': 'focused()',
  },
})
export class MorphSliderThumb implements OnInit, OnDestroy {
  readonly ariaLabel = input<string | undefined>(undefined, { alias: 'aria-label' });
  protected readonly root = inject(MorphSliderRoot);
  readonly element: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  readonly size = signal<{ width: number; height: number } | undefined>(undefined);
  readonly index = computed(() => {
    this.root.version();
    return this.root.core.indexOf(this.element);
  });
  readonly value = computed(() => {
    const index = this.index();
    return index >= 0 ? this.root.values()[index] : undefined;
  });
  protected readonly label = computed(() => {
    this.root.values();
    return this.ariaLabel() || this.root.core.label(this.index()) || null;
  });
  private observer: ResizeObserver | null = null;

  ngOnInit(): void {
    this.root.core.addThumb(this.element);
    this.root.version.update((v) => v + 1);
    // Radix's useSize: the border box, followed while mounted
    this.size.set({ width: this.element.offsetWidth, height: this.element.offsetHeight });
    this.observer = new ResizeObserver((entries) => {
      const box = entries[0]?.borderBoxSize?.[0];
      this.size.set(box ? { width: box.inlineSize, height: box.blockSize } : { width: this.element.offsetWidth, height: this.element.offsetHeight });
    });
    this.observer.observe(this.element, { box: 'border-box' });
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.root.core.removeThumb(this.element);
    this.root.version.update((v) => v + 1);
  }

  protected focused(): void {
    this.root.core.valueIndexToChange = this.index();
  }
}

@Directive({
  selector: '[morphSliderThumbPlace]',
  host: {
    '[style.transform]': "'var(--radix-slider-thumb-transform)'",
    '[style.position]': "'absolute'",
    '[style.left]': "place('left')",
    '[style.right]': "place('right')",
    '[style.top]': "place('top')",
    '[style.bottom]': "place('bottom')",
  },
})
export class MorphSliderThumbPlace {
  private readonly root = inject(MorphSliderRoot);
  private readonly thumb = contentChild(MorphSliderThumb);
  private readonly at = computed(() => {
    const thumb = this.thumb();
    this.root.orientationValue();
    this.root.direction();
    this.root.inverted();
    const edges = this.root.core.edges();
    const value = thumb?.value();
    const percent = value === undefined ? 0 : this.root.core.percent(value);
    const offset = this.root.core.thumbOffset(thumb?.size()?.[edges.size], percent);
    return { edge: edges.startEdge, place: 'calc(' + percent + '% + ' + offset + 'px)' };
  });

  protected place(side: string): string | null {
    const at = this.at();
    return at.edge === side ? at.place : null;
  }
}
`;
