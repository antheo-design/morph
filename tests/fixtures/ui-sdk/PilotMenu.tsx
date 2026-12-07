'use client';

/*
 * The UI SDK pilot's menu (commit 36a5d5a0), as morph's fixture: the primitive (`menuBehaviour`) and its keyboard and
 * dismiss helpers (`enabledItems`, `panelKeydown`, `dismissWhileOpen`, `triggerKeydown`) are copied as they are from
 * src/components/creative/pixel-menu/pixel-menu.tsx and panel.tsx; the parts are rendered onto our own elements with
 * createParts and `render`, as the pilot does. The pixel effects, the liquid glass and the compound API around them are
 * left out (morph converts them on their own, or not, apart from UI SDK): one component holds the root and its parts.
 */

import { useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { bindLayer, createChange, createRovingFocus, createTypeahead, definePrimitive, elements, isTypeaheadKey } from '@ui-sdk/core';
import { createParts } from '@ui-sdk/react/primitive';
import './PilotMenu.css';

/** The rows the keyboard can reach. */
function enabledItems(panel: HTMLElement | null): HTMLElement[] {
  if (!panel) return [];
  return Array.from(panel.querySelectorAll<HTMLElement>('[data-pm-item]:not([aria-disabled="true"])'));
}

/** What the open panel's keys need from its primitive (UI SDK): its roving focus, its typeahead, and how it closes. */
interface PanelKeys {
  roving: { keydown: (event: KeyboardEvent, el: HTMLElement) => unknown };
  typeahead: ReturnType<typeof createTypeahead>;
  leave: (focusTrigger: boolean, event?: Event) => void;
}

/**
 * The open panel's keys, as its primitive's content part hears them: the arrows, Home and End walk the rows (UI
 * SDK's roving focus, round the ends), letters find a row (its typeahead: a word typed quickly, or one letter again
 * for the next), Enter and Space choose the row, and Tab closes it. Escape is the layer's (dismissWhileOpen).
 */
function panelKeydown(event: KeyboardEvent, panel: HTMLElement, keys: PanelKeys): void {
  const items = enabledItems(panel);
  const active = document.activeElement as HTMLElement | null;
  const index = active ? items.indexOf(active) : -1;
  if (index >= 0 && keys.roving.keydown(event, items[index])) return;
  switch (event.key) {
    case 'ArrowDown':
    case 'ArrowUp':
    case 'Home':
    case 'End':
      // the panel itself has the focus (opened by the pointer): to its first row, or its last
      event.preventDefault();
      (event.key === 'ArrowDown' || event.key === 'Home' ? items[0] : items[items.length - 1])?.focus({ preventScroll: true });
      return;
    case 'Tab':
      keys.leave(false, event);
      return;
    case 'Enter':
    case ' ':
      // a space inside a word being typed is part of the word
      if (index < 0 || (event.key === ' ' && keys.typeahead.active())) break;
      event.preventDefault();
      items[index].click();
      return;
  }
  if (!isTypeaheadKey(event) || !items.length) return;
  if (event.key === ' ') event.preventDefault();
  const found = keys.typeahead(event.key, items.map((el) => el.dataset.pmLabel ?? ''), index);
  if (found !== -1) items[found].focus({ preventScroll: true });
}

/** What dismissWhileOpen reads from the content part. */
interface DismissPart {
  store: { get: () => { open: boolean }; subscribe: (listener: () => void) => () => void };
  props: { inside: { current: HTMLElement | null } };
  api: { dismiss: (reason: string, event?: Event) => void };
}

/**
 * While the panel is open it's a layer in UI SDK's stack: Escape, or a press outside `inside` (the menu's root, its
 * trigger included), dismisses the topmost. Closing, it leaves the stack at once, though it stays on the page for
 * its exit.
 */
function dismissWhileOpen(el: HTMLElement, part: DismissPart): () => void {
  let release: (() => void) | undefined;
  const sync = () => {
    const open = part.store.get().open;
    if (open && !release) {
      release = bindLayer(el, {
        contains: (target) => !!part.props.inside.current?.contains(target as Node),
        onDismiss: (reason, event) => part.api.dismiss(reason, event),
      });
    } else if (!open && release) {
      release();
      release = undefined;
    }
  };
  sync();
  const stop = part.store.subscribe(sync);
  return () => {
    stop();
    release?.();
  };
}

/** What a trigger's keys need from its primitive. */
interface TriggerKeys {
  isOpen: () => boolean;
  rows: () => HTMLElement[];
  setOpen: (open: boolean, reason?: string, event?: Event) => unknown;
}

/**
 * The trigger's keys, as its primitive's trigger part hears them: the arrows open the panel on its first row (its
 * last, going up), or go into it when it's open; Enter and Space (the button's own click) open it on its first row.
 */
function triggerKeydown(event: KeyboardEvent, keys: TriggerKeys, intent: MutableRefObject<'first' | 'last' | null>): void {
  switch (event.key) {
    case 'ArrowDown':
    case 'ArrowUp': {
      event.preventDefault();
      const last = event.key === 'ArrowUp';
      if (keys.isOpen()) {
        const rows = keys.rows();
        rows[last ? rows.length - 1 : 0]?.focus({ preventScroll: true });
      } else {
        intent.current = last ? 'last' : 'first';
        keys.setOpen(true, 'trigger-press', event);
      }
      break;
    }
    case 'Enter':
    case ' ':
      intent.current = 'first';
      break;
  }
}

interface MenuBehaviourOptions {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * The menu's behaviour, on UI SDK: its trigger's and rows' keys (roving focus, typeahead), dismissal (Escape or a
 * press outside, the topmost layer first), focus back to the trigger, and what an agent can do with it: open,
 * close, toggle, or select a row by its label. Its look, its placement and when it mounts stay ours.
 */
const menuBehaviour = definePrimitive({
  name: 'menu',
  options: { open: 'boolean', onOpenChange: 'callback' },
  state: (options: MenuBehaviourOptions) => ({ open: options.open ?? false, highlighted: null as string | null }),
  sync: (options: MenuBehaviourOptions) => (options.open === undefined ? {} : { open: options.open }),
  api: (context) => {
    const change = createChange(context);
    const setOpen = (open: boolean, reason = 'imperative', event?: Event) => change('open', open, { reason, event });
    const rows = () => enabledItems(context.element('content') ?? null);
    const listed = () => elements<{ disabled?: boolean }>(context, 'item').map(({ key, el, props }) => ({ value: key, label: el.dataset.pmLabel ?? key, disabled: !!props.disabled }));
    return {
      roving: createRovingFocus(context, { slot: 'item', key: 'highlighted', loop: () => true, focusable: (part) => !(part.props as { disabled?: boolean }).disabled }),
      typeahead: createTypeahead(),
      rows,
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
      /** Escape (back to the trigger, when the focus was in the menu) or a press outside (the focus stays where it went). */
      dismiss: (reason: string, event?: Event) => {
        const content = context.element('content');
        const inside = reason === 'escape-key' && !!content && content.contains(document.activeElement);
        setOpen(false, reason, event);
        if (inside) context.element('trigger')?.focus({ preventScroll: true });
      },
      /** Tab out of the menu: it closes, the focus going on. */
      leave: (focusTrigger: boolean, event?: Event) => {
        setOpen(false, 'focus-out', event);
        if (focusTrigger) context.element('trigger')?.focus({ preventScroll: true });
      },
      /** Its rows while it's open, for an agent. */
      items: listed,
      /** Chooses a row by its label, as a click on it would. */
      select: (row: string) => {
        const want = row.trim().toLocaleLowerCase();
        const found = elements(context, 'item').find(({ key, el }) => key === row || (el.dataset.pmLabel ?? '').trim().toLocaleLowerCase() === want);
        if (!found) throw new Error(`No row "${row}" in this menu. Its rows: ${listed().map((r) => r.label).join(', ') || 'none while it is closed'}.`);
        if (found.el.getAttribute('aria-disabled') === 'true') throw new Error(`"${row}" is disabled now.`);
        found.el.click();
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
  agent: { actions: ['open', 'close', 'toggle', 'select'], items: (api) => api.items() },
});

/** The menu's parts: each renders our own element (through `render`), adding only behaviour. */
const MenuParts = createParts(menuBehaviour, { trigger: 'button', content: 'div', item: 'div' });

export interface PilotMenuRow {
  label: string;
  disabled?: boolean;
}

export interface PilotMenuProps {
  label?: string;
  rows?: PilotMenuRow[];
}

const ROWS: PilotMenuRow[] = [{ label: 'Profile' }, { label: 'Billing' }, { label: 'Team', disabled: true }, { label: 'Settings' }, { label: 'Log out' }];

/** A button opening a menu of actions; the row picked last is shown under it. */
export function PilotMenuDemo({ label = 'Account', rows = ROWS }: PilotMenuProps) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const intentRef = useRef<'first' | 'last' | null>(null);

  // where the focus goes as it opens: the row the keys asked for, else the panel itself
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    const want = intentRef.current;
    intentRef.current = null;
    const items = enabledItems(panel);
    const row = want === 'first' ? items[0] : want === 'last' ? items[items.length - 1] : undefined;
    (row ?? panel).focus({ preventScroll: true });
  }, [open]);

  const choose = (row: string) => {
    setPicked(row);
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };

  return (
    <MenuParts.Root open={open} onOpenChange={setOpen}>
      <div className="pm-demo">
      <div ref={rootRef} className="pm-root">
        <MenuParts.Trigger
          intent={intentRef}
          render={
            <button ref={triggerRef} type="button" className="pm-trigger" aria-haspopup="menu" aria-expanded={open} data-state={open ? 'open' : 'closed'} onClick={() => setOpen(!open)}>
              {label}
            </button>
          }
        />
        {open && (
          <MenuParts.Content
            inside={rootRef}
            render={
              <div ref={panelRef} role="menu" tabIndex={-1} aria-label={label} className="pm-panel">
                {rows.map((row) => (
                  <MenuParts.Item
                    key={row.label}
                    value={row.label}
                    disabled={row.disabled}
                    render={
                      <div
                        role="menuitem"
                        tabIndex={-1}
                        data-pm-item=""
                        data-pm-label={row.label}
                        aria-disabled={row.disabled || undefined}
                        className="pm-row"
                        onClick={() => {
                          if (!row.disabled) choose(row.label);
                        }}
                      >
                        {row.label}
                      </div>
                    }
                  />
                ))}
              </div>
            }
          />
        )}
      </div>
      <p className="pm-picked">{picked ? `Picked ${picked}` : 'Nothing picked'}</p>
      </div>
    </MenuParts.Root>
  );
}
