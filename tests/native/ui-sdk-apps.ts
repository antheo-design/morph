/** Small primitives of our own on UI SDK, with the shapes real components have. Each is the start of an app's file. */
export const HEAD = `
import { definePrimitive, createChange, createRovingFocus, bindLayer, elements } from '@ui-sdk/core';
import { createParts, usePart, usePrimitive } from '@ui-sdk/react/primitive';
import { createAgent } from '@ui-sdk/react/agent';
import { useRef, useState, StrictMode, type KeyboardEvent as ReactKey } from 'react';
`;

/** One value, held by the primitive or by its owner. */
export const LAMP = `
interface LampOptions { on?: boolean; defaultOn?: boolean; onOnChange?: (on: boolean, details: { reason: string }) => void }
const lamp = definePrimitive({
  name: 'lamp',
  options: { on: 'boolean', defaultOn: 'boolean', onOnChange: 'callback' },
  state: (o: LampOptions) => ({ on: o.on ?? o.defaultOn ?? false }),
  sync: (o: LampOptions) => (o.on === undefined ? {} : { on: o.on }),
  api: (context) => {
    const change = createChange(context);
    const setOn = (on: boolean, reason = 'imperative', event?: Event) => change('on', on, { reason, event });
    return {
      setOn: (on: boolean) => setOn(on),
      flip: (event?: Event) => setOn(!context.store.get().on, 'press', event),
      press: () => {
        const el = context.element('control');
        if (!(el instanceof HTMLElement)) throw new Error('no control');
        el.click();
      },
    };
  },
  slots: (slot) => ({
    root: slot({}),
    control: slot({
      attrs: (state) => ({ type: 'button', role: 'switch', 'aria-checked': String(state.on), 'data-on': state.on ? '' : undefined, 'data-mode': state.on ? 'lit' : 'dark' }),
      on: { click: (event, { api }) => api.flip(event) },
    }),
    note: slot({ present: (state) => state.on }),
  }),
  agent: { actions: ['setOn', 'press'] },
});
const Lamp = createParts(lamp, { root: 'div', control: 'button', note: 'p' });
`;

/** Parts by key, each with a button of the author's own, and actions that press them. */
export const TASKS = `
interface Task { id: string; label: string; done: boolean }
interface TasksOptions { tasks?: Task[] }
function labelIn(el: HTMLElement): string {
  return el.getAttribute('aria-label') ?? el.textContent ?? '';
}
const tasksBehaviour = definePrimitive({
  name: 'tasks',
  options: { tasks: 'value' },
  state: (o: TasksOptions) => ({ tasks: o.tasks ?? [] }),
  sync: (o: TasksOptions) => ({ tasks: o.tasks ?? [] }),
  api: (context) => ({
    finish: (label: string) => {
      const task = context.store.get().tasks.find((one) => one.label === label || one.id === label);
      if (!task) throw new Error('No task "' + label + '".');
      const el = context.element('tick', task.id);
      if (!(el instanceof HTMLElement)) throw new Error('Not on the page.');
      el.click();
    },
    names: () => elements(context, 'tick').map(({ key, el }) => key + ':' + labelIn(el)),
    next: (el: HTMLElement | null | undefined, step: number) => {
      const list = el?.closest('[role="list"]');
      const all = Array.from(list?.querySelectorAll<HTMLElement>('button') ?? []);
      const target = all[(all.indexOf(el as HTMLElement) + step + all.length) % all.length];
      target?.focus();
      return target && document.activeElement === target ? labelIn(target) : 'nowhere';
    },
    items: () => context.store.get().tasks.map((one) => ({ value: one.id, label: one.label })),
  }),
  slots: (slot) => ({
    root: slot({}),
    tick: slot<{ value: string }>({
      props: { value: 'string' },
      on: { keydown: (event, { el, api }) => { if (event.key === 'ArrowDown') { event.preventDefault(); api.next(el, 1); } } },
    }),
  }),
  agent: { actions: ['finish'], items: (api) => api.items() },
});
const Tasks = createParts(tasksBehaviour, { root: 'ul', tick: 'button' });
`;

/** A menu: a layer that a press outside, Escape and the back button close, with the focus going back. */
export const MENU = `
interface MenuOptions { open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean, details: { reason: string }) => void }
const menu = definePrimitive({
  name: 'small-menu',
  options: { open: 'boolean', defaultOpen: 'boolean', onOpenChange: 'callback' },
  state: (o: MenuOptions) => ({ open: o.open ?? o.defaultOpen ?? false, highlighted: null as string | null }),
  sync: (o: MenuOptions) => (o.open === undefined ? {} : { open: o.open }),
  api: (context) => {
    const change = createChange(context);
    const setOpen = (open: boolean, reason = 'imperative', event?: Event) => change('open', open, { reason, event });
    return {
      roving: createRovingFocus(context, { slot: 'item', key: 'highlighted', loop: () => true }),
      isOpen: () => context.store.get().open,
      toggle: () => setOpen(!context.store.get().open, 'trigger-press'),
      dismiss: (reason: string, event?: Event) => {
        const content = context.element('content');
        const inside = !!content && content.contains(document.activeElement);
        setOpen(false, reason, event);
        console.log('focus was inside', inside);
        context.element('trigger')?.focus({ preventScroll: true });
      },
    };
  },
  slots: (slot) => ({
    trigger: slot({ attrs: (state) => ({ type: 'button', 'aria-expanded': String(state.open) }), on: { click: (_event, { api }) => api.toggle() } }),
    content: slot({
      present: (state) => state.open,
      attrs: () => ({ role: 'menu', 'data-side': 'bottom' }),
      bind: (el, part) => bindLayer(el, { active: () => part.api.isOpen(), onDismiss: (reason: string, event?: Event) => part.api.dismiss(reason, event) }),
    }),
    item: slot<{ value: string }>({ props: { value: 'string' }, attrs: () => ({ role: 'menuitem' }), bind: (el, part) => part.api.roving.bind(el, part) }),
  }),
});
const Menu = createParts(menu, { trigger: 'button', content: 'div', item: 'button' });
`;

/** A field whose text the primitive holds, with its keys, and a panel that folds. */
export const SEARCH = `
interface SearchOptions { defaultQuery?: string; onQueryChange?: (query: string) => void; onPick?: (query: string) => void }
const search = definePrimitive({
  name: 'search',
  options: { defaultQuery: 'string', onQueryChange: 'callback', onPick: 'callback' },
  state: (o: SearchOptions) => ({ query: o.defaultQuery ?? '' }),
  api: (context) => {
    const change = createChange(context);
    return {
      setQuery: (query: string, event?: Event) => change('query', query, { reason: 'input', event }),
      pick: () => context.options().onPick?.(context.store.get().query),
      clear: () => {
        const el = context.element('field');
        change('query', '', { reason: 'clear' });
        if (el instanceof HTMLInputElement) el.focus();
      },
    };
  },
  slots: (slot) => ({
    root: slot({}),
    field: slot({
      attrs: (state) => ({ type: 'search', value: state.query }),
      on: {
        input: (event, { api }) => api.setQuery((event.target as HTMLInputElement).value, event),
        keydown: (event, { api }) => { if (event.key === 'Enter') { event.preventDefault(); api.pick(); } },
      },
    }),
    clear: slot({ present: (state) => state.query !== '', attrs: () => ({ type: 'button', 'aria-label': 'Clear' }), on: { click: (_event, { api }) => api.clear() } }),
  }),
});
const Search = createParts(search, { root: 'div', field: 'input', clear: 'button' });
`;

/** Words, some of which come and go with the `hidden` attribute. */
export const NOTE = `
const note = definePrimitive({
  name: 'note',
  options: {},
  state: (_o: object) => ({ n: 0 }),
  api: (context) => ({ more: () => context.store.set({ n: context.store.get().n + 1 }) }),
  slots: (slot) => ({
    root: slot({}),
    title: slot({}),
    body: slot({ attrs: (state) => ({ hidden: state.n % 2 ? '' : undefined }) }),
    more: slot({ attrs: () => ({ type: 'button' }), on: { click: (_event, { api }) => api.more() } }),
  }),
});
const Note = createParts(note, { root: 'div', title: 'div', body: 'p', more: 'button' });
`;

/** Rows whose presses are heard by what is around them, as one listener for a whole list does. */
export const ROWS = `
const rows = definePrimitive({
  name: 'rows',
  options: { onPick: 'callback' },
  state: (_o: { onPick?: (id: string) => void }) => ({ last: '' }),
  api: (context) => ({ pick: (id: string) => { context.store.set({ last: id }); context.options().onPick?.(id); } }),
  slots: (slot) => ({
    root: slot({ on: { click: (event, { api }) => { const id = (event.target as HTMLElement).closest('[data-id]')?.getAttribute('data-id'); if (id) api.pick(id); } } }),
    row: slot<{ value: string }>({ props: { value: 'string' }, attrs: (state, part) => ({ type: 'button', 'data-id': part.props.value, 'aria-pressed': String(state.last === part.props.value) }) }),
    go: slot({ attrs: () => ({ type: 'button' }), on: { click: () => {} } }),
  }),
});
const Rows = createParts(rows, { root: 'div', row: 'button', go: 'button' });
`;

/** Fields that hear when they are changed, not only typed in. */
export const TICKS = `
const ticks = definePrimitive({
  name: 'ticks',
  options: { onTell: 'callback' },
  state: (_o: { onTell?: (what: string) => void }) => ({}),
  api: (context) => ({ tell: (what: string) => context.options().onTell?.(what) }),
  slots: (slot) => ({
    root: slot({}),
    box: slot({ attrs: () => ({ type: 'checkbox' }), on: { change: (event, { api }) => api.tell('ticked ' + (event.target as HTMLInputElement).checked) } }),
    field: slot({
      on: {
        focus: (_e, { api }) => api.tell('focus'),
        focusin: (_e, { api }) => api.tell('focusin'),
        blur: (_e, { api }) => api.tell('blur'),
        input: (event, { api }) => api.tell('input ' + (event.target as HTMLInputElement).value),
        change: (event, { api }) => api.tell('changed ' + (event.target as HTMLInputElement).value),
      },
    }),
    lines: slot({ attrs: () => ({ rows: '3' }) }),
  }),
});
const Ticks = createParts(ticks, { root: 'div', box: 'input', field: 'input', lines: 'textarea' });
`;
