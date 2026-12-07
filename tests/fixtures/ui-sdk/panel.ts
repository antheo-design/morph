/*
 * The pilot menus' shared keys and dismissal (src/components/creative/pixel-menu/panel.tsx at commit 36a5d5a0), copied
 * as they are: framework-free code over UI SDK's core, which morph converts as a plain module.
 */

import { bindLayer, createTypeahead, isTypeaheadKey } from '@ui-sdk/core';
import type { MutableRefObject } from 'react';

/** The rows the keyboard can reach. */
export function enabledItems(panel: HTMLElement | null): HTMLElement[] {
  if (!panel) return [];
  return Array.from(panel.querySelectorAll<HTMLElement>('[data-pm-item]:not([aria-disabled="true"])'));
}

/** What the open panel's keys need from its primitive (UI SDK): its roving focus, its typeahead, and how it closes. */
export interface PanelKeys {
  roving: { keydown: (event: KeyboardEvent, el: HTMLElement) => unknown };
  typeahead: ReturnType<typeof createTypeahead>;
  leave: (focusTrigger: boolean, event?: Event) => void;
}

/**
 * The open panel's keys, as its primitive's content part hears them: the arrows, Home and End walk the rows (UI
 * SDK's roving focus, round the ends), letters find a row (its typeahead: a word typed quickly, or one letter again
 * for the next), Enter and Space choose the row, and Tab closes it. Escape is the layer's (dismissWhileOpen).
 */
export function panelKeydown(event: KeyboardEvent, panel: HTMLElement, keys: PanelKeys): void {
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
export function dismissWhileOpen(el: HTMLElement, part: DismissPart): () => void {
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
export interface TriggerKeys {
  isOpen: () => boolean;
  rows: () => HTMLElement[];
  setOpen: (open: boolean, reason?: string, event?: Event) => unknown;
}

/**
 * The trigger's keys, as its primitive's trigger part hears them: the arrows open the panel on its first row (its
 * last, going up), or go into it when it's open; Enter and Space (the button's own click) open it on its first row.
 */
export function triggerKeydown(event: KeyboardEvent, keys: TriggerKeys, intent: MutableRefObject<'first' | 'last' | null>): void {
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
