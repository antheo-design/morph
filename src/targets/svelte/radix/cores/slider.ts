import type { SvelteCore } from './core.js';

/**
 * Radix Slider (`@radix-ui/react-slider`, read from its installed source) as Svelte 5, over the framework-free logic of
 * slider-logic.ts: Root `<span dir data-orientation aria-disabled data-disabled>` (Radix's horizontal root writes its
 * direction as `dir`; `--radix-slider-thumb-transform` set in its style), Track `<span data-disabled data-orientation>`,
 * Range `<span data-orientation data-disabled>` placed by its start and end edges, and each Thumb as Radix renders it:
 * a positioning `<span>` (`transform: var(--radix-slider-thumb-transform); position: absolute; <start edge>:
 * calc(<percent>% + <in-bounds offset>px)`) around the `<span role="slider">` with aria-valuemin / -valuenow / -valuemax,
 * aria-orientation, data-orientation, data-disabled and tabindex 0; hidden (`display: none`) until it knows its index,
 * as Radix's is on its first render. Inside a form a hidden input carries each value under the thumb's name. The
 * direction is the root's dir, else a DirectionProvider's (the direction core's context), else ltr.
 */
export const sliderCore: SvelteCore = {
  ns: 'Slider',
  parts: ['Root', 'Track', 'Range', 'Thumb'],
  requires: ['direction'],
  logic: 'slider',
  files: {
    'context.ts': `import { getContext, setContext } from 'svelte';
import type { RadixSliderCore, SliderSettings } from '../slider-logic.js';

/** What a Slider's Root gives its parts. */
export interface SliderContext {
  readonly core: RadixSliderCore;
  readonly settings: SliderSettings;
  readonly values: number[];
  readonly name: string | undefined;
  readonly form: string | undefined;
  /** changes when a thumb mounts or leaves (the thumbs' indices are read again) */
  readonly version: number;
  thumbsChanged(): void;
}

const KEY = Symbol('radix-slider');

export function setSlider(context: SliderContext): void {
  setContext(KEY, context);
}

export function getSlider(): SliderContext {
  const context = getContext<SliderContext | undefined>(KEY);
  if (!context) throw new Error('A Slider part must be inside its Slider Root.');
  return context;
}
`,
    'types.ts': `import type { HTMLAttributes } from 'svelte/elements';

export type RootProps = Omit<HTMLAttributes<HTMLSpanElement>, 'dir' | 'defaultValue'> & {
  name?: string;
  min?: number;
  max?: number;
  step?: number;
  orientation?: 'horizontal' | 'vertical';
  disabled?: boolean;
  minStepsBetweenThumbs?: number;
  defaultValue?: number[];
  value?: number[];
  onValueChange?: (value: number[]) => void;
  onValueCommit?: (value: number[]) => void;
  inverted?: boolean;
  dir?: 'ltr' | 'rtl';
  form?: string;
  ref?: HTMLSpanElement | null;
};

export type TrackProps = HTMLAttributes<HTMLSpanElement> & { ref?: HTMLSpanElement | null };
export type RangeProps = HTMLAttributes<HTMLSpanElement> & { ref?: HTMLSpanElement | null };
export type ThumbProps = HTMLAttributes<HTMLSpanElement> & { name?: string; ref?: HTMLSpanElement | null };
`,
    'Root.svelte': `<script lang="ts">
  import { untrack } from 'svelte';
  import { RadixSliderCore, type SliderSettings } from '../slider-logic.js';
  import { useDirection } from '../direction/context.js';
  import { setSlider } from './context.js';
  import type { RootProps } from './types.js';

  let {
    name,
    min = 0,
    max = 100,
    step = 1,
    orientation = 'horizontal',
    disabled = false,
    minStepsBetweenThumbs = 0,
    defaultValue,
    value,
    onValueChange,
    onValueCommit,
    inverted = false,
    dir,
    form,
    children,
    ref = $bindable(null),
    style,
    onkeydown,
    onpointerdown,
    onpointermove,
    onpointerup,
    ...rest
  }: RootProps = $props();
  const readDirection = useDirection();
  const direction = $derived(readDirection(dir));
  // Radix's useControllableState: the default is read once ([min] when none); a given value is the parent's
  let own: number[] = $state(untrack(() => defaultValue ?? [min]));
  let version = $state(0);
  const settings: SliderSettings = $derived({ value, min, max, step, orientation, disabled, minStepsBetweenThumbs, inverted, dir: direction });
  const core = new RadixSliderCore({
    settings: () => settings,
    own: () => own,
    setOwn: (next) => {
      own = next;
    },
    valueChange: (next) => onValueChange?.(next),
    valueCommit: (next) => onValueCommit?.(next),
    root: () => ref,
  });
  setSlider({
    core,
    get settings() {
      return settings;
    },
    get values() {
      return value !== undefined ? value : own;
    },
    get name() {
      return name;
    },
    get form() {
      return form;
    },
    get version() {
      return version;
    },
    thumbsChanged() {
      version += 1;
    },
  });
  const attrs = $derived({
    ...(orientation === 'horizontal' ? { dir: direction } : {}),
    'data-orientation': orientation,
    'aria-disabled': disabled,
    'data-disabled': disabled ? '' : undefined,
    ...(orientation === 'vertical' && dir !== undefined ? { dir } : {}),
    ...rest,
    onkeydown: (event: KeyboardEvent & { currentTarget: EventTarget & HTMLSpanElement }) => {
      onkeydown?.(event);
      if (!event.defaultPrevented) core.keydown(event);
    },
    onpointerdown: (event: PointerEvent & { currentTarget: EventTarget & HTMLSpanElement }) => {
      onpointerdown?.(event);
      if (!event.defaultPrevented) core.pointerdown(event);
    },
    onpointermove: (event: PointerEvent & { currentTarget: EventTarget & HTMLSpanElement }) => {
      onpointermove?.(event);
      if (!event.defaultPrevented) core.pointermove(event);
    },
    onpointerup: (event: PointerEvent & { currentTarget: EventTarget & HTMLSpanElement }) => {
      onpointerup?.(event);
      if (!event.defaultPrevented) core.pointerup(event);
    },
  });
  const transform = $derived(orientation === 'horizontal' ? 'translateX(-50%)' : 'translateY(50%)');
</script>

<span bind:this={ref} {...attrs} {style} style:--radix-slider-thumb-transform={transform}>{@render children?.()}</span>
`,
    'Track.svelte': `<script lang="ts">
  import { getSlider } from './context.js';
  import type { TrackProps } from './types.js';

  let { children, ref = $bindable(null), ...rest }: TrackProps = $props();
  const slider = getSlider();
  const attrs = $derived({ 'data-disabled': slider.settings.disabled ? '' : undefined, 'data-orientation': slider.settings.orientation, ...rest });
</script>

<span bind:this={ref} {...attrs}>{@render children?.()}</span>
`,
    'Range.svelte': `<script lang="ts">
  import { getSlider } from './context.js';
  import type { RangeProps } from './types.js';

  let { children, ref = $bindable(null), style, ...rest }: RangeProps = $props();
  const slider = getSlider();
  const attrs = $derived({ 'data-orientation': slider.settings.orientation, 'data-disabled': slider.settings.disabled ? '' : undefined, ...rest });
  const edges = $derived(slider.core.edges());
  const offsets = $derived((void slider.values, slider.core.range()));
  const at = (edge: string): string | undefined => (edges.startEdge === edge ? offsets.start + '%' : edges.endEdge === edge ? offsets.end + '%' : undefined);
</script>

<span bind:this={ref} {...attrs} {style} style:left={at('left')} style:right={at('right')} style:top={at('top')} style:bottom={at('bottom')}>{@render children?.()}</span>
`,
    'Thumb.svelte': `<script lang="ts">
  import { untrack } from 'svelte';
  import { getSlider } from './context.js';
  import type { ThumbProps } from './types.js';

  let { name, children, ref = $bindable(null), style, onfocus, 'aria-label': ariaLabel, ...rest }: ThumbProps = $props();
  const slider = getSlider();
  let size: { width: number; height: number } | undefined = $state(undefined);
  // the thumb joins the slider's thumbs once mounted (its index is its place among them), and leaves on unmount
  $effect(() => {
    const node = ref;
    if (!node) return;
    slider.core.addThumb(node);
    untrack(() => slider.thumbsChanged());
    // Radix's useSize: the border box, followed while mounted
    size = { width: node.offsetWidth, height: node.offsetHeight };
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const box = entry?.borderBoxSize?.[0];
      size = box ? { width: box.inlineSize, height: box.blockSize } : { width: node.offsetWidth, height: node.offsetHeight };
    });
    observer.observe(node, { box: 'border-box' });
    return () => {
      observer.disconnect();
      slider.core.removeThumb(node);
      untrack(() => slider.thumbsChanged());
    };
  });
  const index = $derived((void slider.version, slider.core.indexOf(ref)));
  const value = $derived(index >= 0 ? slider.values[index] : undefined);
  const percent = $derived(value === undefined ? 0 : slider.core.percent(value));
  const edges = $derived(slider.core.edges());
  const offset = $derived(slider.core.thumbOffset(size?.[edges.size], percent));
  const place = $derived('calc(' + percent + '% + ' + offset + 'px)');
  const inForm = $derived(ref ? !!slider.form || !!ref.closest('form') : true);
  const inputName = $derived(name ?? (slider.name ? slider.name + (slider.values.length > 1 ? '[]' : '') : undefined));
  const attrs = $derived({
    role: 'slider',
    'aria-label': ariaLabel || slider.core.label(index),
    'aria-valuemin': slider.settings.min,
    'aria-valuenow': value,
    'aria-valuemax': slider.settings.max,
    'aria-orientation': slider.settings.orientation,
    'data-orientation': slider.settings.orientation,
    'data-disabled': slider.settings.disabled ? '' : undefined,
    tabindex: slider.settings.disabled ? undefined : 0,
    ...rest,
    style: value === undefined ? 'display: none;' : style,
    onfocus: (event: FocusEvent & { currentTarget: EventTarget & HTMLSpanElement }) => {
      onfocus?.(event);
      if (!event.defaultPrevented) slider.core.valueIndexToChange = index;
    },
  });
</script>

<span
  style:transform="var(--radix-slider-thumb-transform)"
  style:position="absolute"
  style:left={edges.startEdge === 'left' ? place : undefined}
  style:right={edges.startEdge === 'right' ? place : undefined}
  style:bottom={edges.startEdge === 'bottom' ? place : undefined}
  style:top={edges.startEdge === 'top' ? place : undefined}
>
  <span bind:this={ref} {...attrs}>{@render children?.()}</span>
</span>
{#if inForm && ref}
  <input style="display: none;" name={inputName} form={slider.form} value={value ?? ''} />
{/if}
`,
    'index.ts': `export { default as Root } from './Root.svelte';
export { default as Track } from './Track.svelte';
export { default as Range } from './Range.svelte';
export { default as Thumb } from './Thumb.svelte';
export type { RootProps, TrackProps, RangeProps, ThumbProps } from './types.js';
`,
  },
};
