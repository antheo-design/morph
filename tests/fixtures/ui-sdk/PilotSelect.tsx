'use client';

/*
 * The UI SDK pilot's dropdown (commit 36a5d5a0), as morph's fixture: the primitive (`selectBehaviour`) is copied as it
 * is from src/components/creative/pixel-menu/dropdown.tsx, and its keys and dismissal come from the pilot's shared
 * panel helpers (./panel.ts, copied from pixel-menu/panel.tsx). The button is a combobox over a listbox of options
 * with real focus; the parts are rendered onto our own elements with createParts and `render`. The pixel effects and
 * the label swap are left out.
 */

import { useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { createChange, createRovingFocus, createTypeahead, definePrimitive } from '@ui-sdk/core';
import { createParts } from '@ui-sdk/react/primitive';
import { dismissWhileOpen, enabledItems, panelKeydown, triggerKeydown } from './panel';
import './PilotMenu.css';

export interface SelectItem {
  value: string;
  label: string;
  disabled?: boolean;
}

interface SelectBehaviourOptions {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  value?: string | null;
  onValueChange?: (value: string | null) => void;
  items?: SelectItem[];
}

/**
 * The select's behaviour, on UI SDK: its button's and options' keys (roving focus, typeahead), dismissal (Escape or
 * a press outside, the topmost layer first), focus back to the button, and what an agent can do with it: open,
 * close, toggle, or set the value to one of its options. Its look, its placement and when its list mounts stay ours.
 */
const selectBehaviour = definePrimitive({
  name: 'select',
  options: { open: 'boolean', onOpenChange: 'callback', value: 'value', onValueChange: 'callback', items: 'value' },
  state: (options: SelectBehaviourOptions) => ({ open: options.open ?? false, value: options.value ?? null, items: options.items ?? [], highlighted: null as string | null }),
  sync: (options: SelectBehaviourOptions) => ({
    ...(options.open === undefined ? {} : { open: options.open }),
    ...(options.value === undefined ? {} : { value: options.value }),
    ...(options.items === undefined ? {} : { items: options.items }),
  }),
  api: (context) => {
    const change = createChange(context);
    const setOpen = (open: boolean, reason = 'imperative', event?: Event) => change('open', open, { reason, event });
    return {
      roving: createRovingFocus(context, { slot: 'item', key: 'highlighted', loop: () => true, focusable: (part) => !(part.props as { disabled?: boolean }).disabled }),
      typeahead: createTypeahead(),
      rows: () => enabledItems(context.element('content') ?? null),
      isOpen: () => context.store.get().open,
      setOpen,
      open: () => {
        setOpen(true);
      },
      close: () => {
        setOpen(false);
      },
      toggle: () => {
        setOpen(!context.store.get().open);
      },
      /** Picks an option by its value, as a click on it would (the list stays as it is). */
      setValue: (value: string) => {
        const item = context.store.get().items.find((i) => i.value === value);
        if (!item) throw new Error(`No option "${value}". Its options: ${context.store.get().items.map((i) => i.label).join(', ')}.`);
        if (item.disabled) throw new Error(`"${item.label}" is disabled now.`);
        return change('value', value, { reason: 'item-press' });
      },
      /** Escape (back to the button, when the focus was in the list) or a press outside (the focus stays where it went). */
      dismiss: (reason: string, event?: Event) => {
        const content = context.element('content');
        const inside = reason === 'escape-key' && !!content && content.contains(document.activeElement);
        setOpen(false, reason, event);
        if (inside) context.element('trigger')?.focus({ preventScroll: true });
      },
      /** Tab out of the list: it closes, the focus going on. */
      leave: (focusTrigger: boolean, event?: Event) => {
        setOpen(false, 'focus-out', event);
        if (focusTrigger) context.element('trigger')?.focus({ preventScroll: true });
      },
    };
  },
  slots: (slot) => ({
    trigger: slot<{ intent: MutableRefObject<'first' | 'last' | null> }>({
      props: { intent: 'value' },
      on: { keydown: (event, { api, props }) => triggerKeydown(event, api, props.intent) },
    }),
    content: slot<{ inside: MutableRefObject<HTMLDivElement | null> }>({
      props: { inside: 'value' },
      on: {
        keydown: (event, { el, api }) => {
          if (el) panelKeydown(event, el, api);
        },
      },
      bind: (el, part) => dismissWhileOpen(el, part),
    }),
    item: slot<{ value: string; disabled?: boolean }>({
      props: { value: 'string', disabled: 'boolean' },
      bind: (el, part) => part.api.roving.bind(el, part),
    }),
  }),
  agent: { actions: ['open', 'close', 'toggle', 'setValue'], closed: true },
});

/** The select's parts: each renders our own element (through `render`), adding only behaviour. */
const SelectParts = createParts(selectBehaviour, { trigger: 'button', content: 'div', item: 'div' });

const OPTIONS: SelectItem[] = [
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large', disabled: true },
  { value: 'huge', label: 'Huge' },
];

export interface PilotSelectProps {
  label?: string;
  options?: SelectItem[];
  placeholder?: string;
}

/** A button showing the value picked, opening a list of the options to pick from. */
export function PilotSelectDemo({ label = 'Size', options = OPTIONS, placeholder = 'Pick one' }: PilotSelectProps) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const intentRef = useRef<'first' | 'last' | null>(null);
  const selected = options.find((o) => o.value === value);

  // where the focus goes as it opens: the option the keys asked for, else the list itself
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!open || !list) return;
    const want = intentRef.current;
    intentRef.current = null;
    const items = enabledItems(list);
    const row = want === 'first' ? items[0] : want === 'last' ? items[items.length - 1] : undefined;
    (row ?? list).focus({ preventScroll: true });
  }, [open]);

  const choose = (next: string) => {
    setValue(next);
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };
  // what its primitive asks for (an agent's setValue): the option picked
  const choosePicked = (next: string | null) => {
    if (next !== null) choose(next);
  };
  const items = options.map((o) => ({ value: o.value, label: o.label, disabled: o.disabled }));

  return (
    <SelectParts.Root open={open} onOpenChange={setOpen} value={value} onValueChange={choosePicked} items={items}>
      <div className="pm-demo">
      <div ref={rootRef} className="pm-root">
        <SelectParts.Trigger
          intent={intentRef}
          render={
            <button
              ref={triggerRef}
              type="button"
              role="combobox"
              aria-haspopup="listbox"
              aria-expanded={open}
              aria-controls={open ? 'pilot-select-list' : undefined}
              aria-label={label}
              data-state={open ? 'open' : 'closed'}
              className="pm-trigger"
              onClick={() => setOpen(!open)}
            >
              {selected?.label ?? placeholder}
            </button>
          }
        />
        {open && (
          <SelectParts.Content
            inside={rootRef}
            render={
              <div ref={listRef} id="pilot-select-list" role="listbox" tabIndex={-1} aria-label={label} className="pm-panel">
                {options.map((option) => (
                  <SelectParts.Item
                    key={option.value}
                    value={option.value}
                    disabled={option.disabled}
                    render={
                      <div
                        role="option"
                        tabIndex={-1}
                        data-pm-item=""
                        data-pm-label={option.label}
                        aria-selected={option.value === value}
                        aria-disabled={option.disabled || undefined}
                        className="pm-option"
                        onClick={() => {
                          if (!option.disabled) choose(option.value);
                        }}
                      >
                        {option.label}
                      </div>
                    }
                  />
                ))}
              </div>
            }
          />
        )}
      </div>
      <p className="pm-picked">{selected ? `Size ${selected.label}` : 'No size yet'}</p>
      </div>
    </SelectParts.Root>
  );
}
