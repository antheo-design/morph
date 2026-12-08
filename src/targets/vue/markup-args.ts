import type { EmittedFile } from '../../types.js';

/**
 * The helper file a Vue conversion writes once when a component passes an element it built to a render prop as it is
 * (`{part(root)}`, see MarkupArg in ir/model).
 */
export const VUE_MARKUP_ARGS_FILE = 'markup-args.ts';
/** The component it exports. */
export const VUE_MARKUP_ARGS = 'MarkupArgs';

const used = new WeakSet<object>();

/** Marks the conversion (keyed by its diagnostics list, as the Radix Slot helper is) as needing the file. */
export function useVueMarkupArgs(conversion: object): void {
  used.add(conversion);
}

/** The file, when a component of the conversion uses it. */
export function vueMarkupArgsFiles(conversion: object, path: string): EmittedFile[] {
  return used.has(conversion) ? [{ path, contents: VUE_MARKUP_ARGS_SOURCE, kind: 'module' }] : [];
}

/**
 * Vue holds an element passed as a value as a functional component (a caller renders it with `<component :is>`). A
 * template has no value made of its own markup, so the component writes that markup as a named slot of this helper,
 * in its own template (its state, refs and slots as they are), and the helper calls the render prop's slot with one
 * functional component per named slot. Each renders its slot with the attributes it is given (a caller's UI SDK part
 * gives its props): the slot's element binds them first, so its own attributes win, as React merges a part's props
 * into `render`'s element. Each is made once, so the element it renders stays the same element across renders.
 */
const VUE_MARKUP_ARGS_SOURCE = `import { defineComponent, type FunctionalComponent, type PropType, type VNodeChild } from 'vue';

/** Calls a render prop's slot with the component's own markup as values: each named slot of this one, as a component. */
export default defineComponent({
  name: 'MarkupArgs',
  inheritAttrs: false,
  props: {
    /** the render prop's slot (\`$slots.part\`); nothing renders without it */
    render: { type: Function as PropType<(props: any) => unknown>, default: undefined },
    /** the slot's other values, by the names its props take */
    values: { type: Object as PropType<Record<string, unknown>>, default: () => ({}) },
  },
  setup(props, { slots }) {
    const made = new Map<string, FunctionalComponent>();
    const valueOf = (name: string): FunctionalComponent => {
      let value = made.get(name);
      if (!value) {
        // (one element is returned as it is, so the component's element is that element: a part's ref binds it)
        value = (_props, { attrs }) => {
          const nodes = slots[name]?.(attrs);
          return nodes?.length === 1 ? nodes[0] : nodes;
        };
        value.inheritAttrs = false;
        made.set(name, value);
      }
      return value;
    };
    return () => {
      const values: Record<string, unknown> = { ...props.values };
      for (const name of Object.keys(slots)) values[name] = valueOf(name);
      return (props.render?.(values) ?? null) as VNodeChild;
    };
  },
});
`;
