'use client';

import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createChange, definePrimitive } from '@ui-sdk/core';
import { createParts } from '@ui-sdk/react/primitive';
import './CommandPalette.css';

/*
 * CommandPalette: search everything and run it from the keyboard. A native modal dialog holds a search field
 * (a combobox) and a list of results in groups (a listbox); arrows move, Enter runs, Escape closes, and an item with
 * its own items opens them as a page (Backspace in an empty field, or the back button, returns).
 *
 * The moment is the reach. The palette grows out of the button that opened it, on a spring, and folds back into it
 * when it closes; an ink highlight glides from result to result; results rise in as you type; a page slides in
 * sideways; and running a command ticks its row before the palette folds away.
 */

export interface CommandItem {
  id: string;
  label: string;
  /** Something quiet at the end: a shortcut ("⌘N"), a kind ("Page"), a count. */
  hint?: string;
  /** Other words it should be found by. */
  keywords?: string[];
  icon?: ReactNode;
  /** Which group it is listed under. Items without one are listed first, ungrouped. */
  group?: string;
  onRun?: () => void;
  /** Its own items: choosing it opens them as a page instead of running. */
  items?: CommandItem[];
  /** The search field's placeholder on that page. */
  placeholder?: string;
}

export interface CommandPaletteLabels {
  title: string;
  placeholder: string;
  back: string;
  results: (n: number) => string;
  empty: (query: string) => string;
  emptyHint: string;
  run: string;
  open: string;
  close: string;
}

const LABELS: CommandPaletteLabels = {
  title: 'Command palette',
  placeholder: 'Search or run a command…',
  back: 'Back',
  results: (n) => (n === 0 ? 'No results' : n === 1 ? '1 result' : `${n} results`),
  empty: (q) => `Nothing matches “${q}”`,
  emptyHint: 'Try a page, a person or an action.',
  run: 'to run',
  open: 'to open',
  close: 'to close',
};

/** The keys at the foot, drawn: a system font draws these arrows in its own colours on some platforms. */
const keyIcon = {
  up: (
    <svg viewBox="0 0 12 12" aria-hidden="true">
      <path d="M6 9.5v-7M3 5.5l3-3 3 3" />
    </svg>
  ),
  down: (
    <svg viewBox="0 0 12 12" aria-hidden="true">
      <path d="M6 2.5v7M3 6.5l3 3 3-3" />
    </svg>
  ),
  enter: (
    <svg viewBox="0 0 12 12" aria-hidden="true">
      <path d="M9.5 2.5v3.5a1 1 0 0 1-1 1h-6M4.5 5l-2 2 2 2" />
    </svg>
  ),
};

export type CommandPaletteColor = 'surface' | 'band' | 'glide' | 'well' | 'text' | 'muted' | 'success' | 'focus' | 'scrim';

/** Each colour's custom property on .cp. */
const COLOR_VARS: Record<CommandPaletteColor, string> = {
  surface: '--cp-surface',
  band: '--cp-band',
  glide: '--cp-glide',
  well: '--cp-well',
  text: '--cp-text',
  muted: '--cp-text-2',
  success: '--cp-success',
  focus: '--cp-focus',
  scrim: '--cp-scrim',
};
const colorVars = (colors?: Partial<Record<CommandPaletteColor, string>>) =>
  Object.fromEntries(Object.entries(colors ?? {}).flatMap(([k, v]) => (v ? [[COLOR_VARS[k as CommandPaletteColor], v]] : [])));

export interface CommandPaletteProps {
  items: CommandItem[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The element it grows out of and folds back into (usually the button that opens it). */
  from?: HTMLElement | null;
  /** Open with this key and ⌘ (Mac) or Ctrl. Empty to turn off. */
  shortcut?: string;
  /** smooth eases out; elastic springs past full size and settles. */
  motion?: 'smooth' | 'elastic';
  theme?: 'auto' | 'light' | 'dark';
  /** Width, px. */
  width?: number;
  /** Corner radius, px. */
  radius?: number;
  /** An icon tile at the start of each row. */
  showIcons?: boolean;
  /** The keys at the foot (hidden on touch screens either way). */
  showFooter?: boolean;
  /**
   * Colours, each optional (left out: the default, which follows light and dark). `glide` is the highlight that slides
   * to the chosen row; `well` the icon tiles; `band` the foot; `scrim` the page behind it.
   */
  colors?: Partial<Record<CommandPaletteColor, string>>;
  labels?: Partial<CommandPaletteLabels>;
  className?: string;
  style?: CSSProperties;
}

type Match = { item: CommandItem; score: number; hits: number[] };

/** What the palette's primitive is told; every value stays ours, and it asks for each change through a callback. */
interface PaletteOptions {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  query?: string;
  onQueryChange?: (query: string) => void;
  /** The highlighted row (its index among the rows shown). */
  active?: number;
  onActiveChange?: (active: number) => void;
  /** The rows shown, in order: what the keys move through and what an agent can run. */
  commands?: { value: string; label: string }[];
  /** Runs (or opens, for a command with its own items) the row at this index. */
  onRun?: (index: number) => void;
  /** Whether a command's page is open, so Backspace in an empty field goes back. */
  canGoBack?: boolean;
  onBack?: () => void;
}

/**
 * The palette's behaviour, on UI SDK: the search field's keys (the arrows and Ctrl+N or Ctrl+P round the ends,
 * Ctrl+Home and Ctrl+End, Enter, Backspace out of a page), and what an agent can do while it's open: search, run a
 * command by its label, go back, close. The native modal dialog keeps its own focus trap, Escape and inert page; the
 * look, the motion and when it opens and closes stay ours.
 */
const paletteBehaviour = definePrimitive({
  name: 'command-palette',
  options: {
    open: 'boolean',
    onOpenChange: 'callback',
    query: 'string',
    onQueryChange: 'callback',
    active: 'number',
    onActiveChange: 'callback',
    commands: 'value',
    onRun: 'callback',
    canGoBack: 'boolean',
    onBack: 'callback',
  },
  controlled: ['open', 'query'],
  state: (o: PaletteOptions) => ({ open: o.open ?? false, query: o.query ?? '', active: o.active ?? 0, commands: o.commands ?? [], canGoBack: !!o.canGoBack }),
  sync: (o: PaletteOptions) => ({
    ...(o.open === undefined ? {} : { open: o.open }),
    ...(o.query === undefined ? {} : { query: o.query }),
    ...(o.active === undefined ? {} : { active: o.active }),
    ...(o.commands === undefined ? {} : { commands: o.commands }),
    canGoBack: !!o.canGoBack,
  }),
  api: (context) => {
    const change = createChange(context);
    const setOpen = (open: boolean) => change('open', open, { reason: 'imperative' });
    const highlight = (active: number, event?: Event) => change('active', active, { reason: 'list-navigation', event });
    const commands = () => context.store.get().commands;
    return {
      open: () => {
        setOpen(true);
      },
      close: () => {
        setOpen(false);
      },
      toggle: () => {
        setOpen(!context.store.get().open);
      },
      /** Types into the search field: only the rows that match stay. */
      setQuery: (query: string) => change('query', query, { reason: 'input' }),
      /** Runs a shown command by its label (or id), as Enter on it would. */
      run: (command: string) => {
        const want = command.trim().toLocaleLowerCase();
        const index = commands().findIndex((c) => c.value === command || c.label.toLocaleLowerCase() === want);
        if (index < 0) throw new Error(`No command "${command}" shown. Shown: ${commands().map((c) => c.label).join(', ') || 'none'}. setQuery first to find others.`);
        context.options().onRun?.(index);
      },
      /** Back out of a command's own page. */
      back: () => {
        if (context.store.get().canGoBack) context.options().onBack?.();
      },
      items: () => commands(),
      /** The search field's keys. */
      keydown: (e: KeyboardEvent) => {
        const { active, commands: rows, query, canGoBack } = context.store.get();
        const count = rows.length;
        if (e.key === 'ArrowDown' || (e.key === 'n' && e.ctrlKey)) {
          e.preventDefault();
          highlight(count ? (active + 1) % count : 0, e);
        } else if (e.key === 'ArrowUp' || (e.key === 'p' && e.ctrlKey)) {
          e.preventDefault();
          highlight(count ? (active - 1 + count) % count : 0, e);
        } else if (e.key === 'Home' && e.ctrlKey) {
          highlight(0, e);
        } else if (e.key === 'End' && e.ctrlKey) {
          highlight(Math.max(0, count - 1), e);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (count) context.options().onRun?.(Math.min(active, count - 1));
        } else if (e.key === 'Backspace' && !query && canGoBack) {
          e.preventDefault();
          context.options().onBack?.();
        }
      },
    };
  },
  slots: (slot) => ({
    root: slot({}),
    input: slot({ on: { keydown: (event, { api }) => api.keydown(event) } }),
  }),
  agent: { actions: ['open', 'close', 'toggle', 'setQuery', 'run', 'back'], items: (api) => api.items() },
});

/** The palette's parts: the dialog and its search field, our own elements (through `render`). */
const PaletteParts = createParts(paletteBehaviour, { root: 'dialog', input: 'input' });

/** Letters of the query found in order in the label (or a keyword); closer and earlier finds score higher. */
function match(item: CommandItem, q: string): Match | null {
  if (!q) return { item, score: 0, hits: [] };
  const needle = q.toLowerCase();
  const tryText = (text: string) => {
    const hay = text.toLowerCase();
    const at = hay.indexOf(needle);
    if (at >= 0) return { score: 100 - at + (at === 0 || hay[at - 1] === ' ' ? 40 : 0), hits: Array.from({ length: needle.length }, (_, i) => at + i) };
    const hits: number[] = [];
    let from = 0;
    for (const ch of needle) {
      const i = hay.indexOf(ch, from);
      if (i < 0) return null;
      hits.push(i);
      from = i + 1;
    }
    const spread = hits[hits.length - 1] - hits[0];
    // found letter by letter: still a match, but scattered bold letters only make it noisy, so nothing is bolded
    return { score: 50 - spread - hits[0], hits: [] };
  };
  const own = tryText(item.label);
  if (own) return { item, ...own };
  for (const k of item.keywords ?? []) {
    const m = tryText(k);
    if (m) return { item, score: m.score - 30, hits: [] };
  }
  return null;
}

function Label({ text, hits }: { text: string; hits: number[] }) {
  if (!hits.length) return <>{text}</>;
  const set = new Set(hits);
  return (
    <>
      {[...text].map((c, i) =>
        set.has(i) ? (
          <b key={i} className="cp-hit">
            {c}
          </b>
        ) : (
          <Fragment key={i}>{c}</Fragment>
        ),
      )}
    </>
  );
}

export function CommandPalette({
  items,
  open,
  onOpenChange,
  from,
  shortcut = 'k',
  motion = 'elastic',
  theme = 'auto',
  width = 560,
  radius = 16,
  showIcons = true,
  showFooter = true,
  colors,
  labels,
  className,
  style,
}: CommandPaletteProps) {
  const L = { ...LABELS, ...labels };
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [stack, setStack] = useState<CommandItem[]>([]);
  const [active, setActive] = useState(0);
  const [ran, setRan] = useState<string | null>(null);
  const [dir, setDir] = useState<'in' | 'out'>('in');
  const page = stack[stack.length - 1];
  const pool = page?.items ?? items;

  // ⌘K / Ctrl+K anywhere
  useEffect(() => {
    if (!shortcut) return;
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === shortcut.toLowerCase()) {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [shortcut, open, onOpenChange]);

  const matches = useMemo(() => pool.map((it) => match(it, query.trim())).filter((m): m is Match => !!m), [pool, query]);
  // groups in the order they first appear; within a group, best match first while searching
  const groups = useMemo(() => {
    const out: { name: string; rows: Match[] }[] = [];
    for (const m of matches) {
      const name = m.item.group ?? '';
      let g = out.find((x) => x.name === name);
      if (!g) out.push((g = { name, rows: [] }));
      g.rows.push(m);
    }
    if (query.trim()) for (const g of out) g.rows.sort((a, b) => b.score - a.score);
    return out;
  }, [matches, query]);
  const flat = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  const current = flat[Math.min(active, flat.length - 1)];

  // whether the last thing the person did was a key: a palette opened from the keyboard just appears
  const byKey = useRef(false);
  useEffect(() => {
    const key = () => (byKey.current = true);
    const point = () => (byKey.current = false);
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', point, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', point, true);
    };
  }, []);

  // grow out of the button that opened it, and fold back into it; quick, because a palette is opened all day
  const shown = useRef<Animation | null>(null);
  const animateFrom = useCallback(
    (el: HTMLDialogElement, reverse: boolean) => {
      const box = el.getBoundingClientRect();
      const src = from?.getBoundingClientRect();
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (byKey.current) {
        return el.animate([{ opacity: reverse ? 1 : 0 }, { opacity: reverse ? 0 : 1 }], { duration: reverse ? 70 : 100, easing: 'ease-out', fill: 'both' });
      }
      if (!src || reduce || !box.width) {
        return el.animate([{ opacity: reverse ? 1 : 0 }, { opacity: reverse ? 0 : 1 }], { duration: reverse ? 110 : 160, easing: 'ease-out', fill: 'both' });
      }
      const dx = src.left + src.width / 2 - (box.left + box.width / 2);
      const dy = src.top + src.height / 2 - (box.top + box.height / 2);
      const sx = Math.max(0.05, src.width / box.width);
      const sy = Math.max(0.05, src.height / box.height);
      const shut = { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0 };
      const full = { transform: 'none', opacity: 1 };
      const spring = motion === 'elastic' ? 'linear(0, 0.063 4%, 0.218 8.2%, 0.776 19.5%, 0.946 25.5%, 1.04 31.8%, 1.069 37.6%, 1.065 42.4%, 1.045 48.5%, 1.003 61.5%, 0.993 70.2%, 1.001 89.8%, 1)' : 'cubic-bezier(0.23, 1, 0.32, 1)';
      return el.animate(reverse ? [full, shut] : [shut, { ...full, offset: 1 }], { duration: reverse ? 140 : 200, easing: reverse ? 'cubic-bezier(0.23, 1, 0.32, 1)' : spring, fill: 'both' });
    },
    [from, motion],
  );

  // a command runs once: the first Enter or click wins until the palette has closed
  const running = useRef(false);
  const runTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(runTimer.current), []);

  const reset = () => {
    setQuery('');
    setStack([]);
    setActive(0);
    setRan(null);
    running.current = false;
  };

  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      el.dataset.state = 'open';
      shown.current = animateFrom(el, false);
      input.current?.focus();
    } else if (open && el.open && el.dataset.state === 'closing') {
      // opened again while it was folding away: drop the fold (its finish never runs) and open from here
      shown.current?.cancel();
      el.dataset.state = 'open';
      shown.current = animateFrom(el, false);
      input.current?.focus();
    } else if (!open && el.open && el.dataset.state !== 'closing') {
      el.dataset.state = 'closing';
      shown.current?.cancel();
      const a = animateFrom(el, true);
      shown.current = a;
      a.onfinish = () => {
        el.close();
        a.cancel();
        el.dataset.state = '';
        reset();
        from?.focus({ preventScroll: true });
      };
    }
  }, [open, animateFrom, from]);

  // the highlight glides to the active row
  const glide = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const g = glide.current;
    const row = list.current?.querySelector<HTMLElement>(`[data-index="${Math.min(active, flat.length - 1)}"]`);
    if (!g) return;
    if (!row) {
      g.dataset.hidden = '';
      return;
    }
    // the first placement on a page jumps; after that it glides
    const first = !('placed' in g.dataset);
    g.toggleAttribute('data-instant', first);
    g.style.setProperty('--y', `${row.offsetTop}px`);
    g.style.setProperty('--h', `${row.offsetHeight}px`);
    delete g.dataset.hidden;
    g.dataset.placed = '';
    row.scrollIntoView({ block: 'nearest' });
  }, [active, flat.length, query, stack.length, open]);

  const enter = (it: CommandItem) => {
    if (it.items?.length) {
      setDir('in');
      setStack((s) => [...s, it]);
      setQuery('');
      setActive(0);
      return;
    }
    if (running.current) return;
    running.current = true;
    setRan(it.id);
    // the row ticks, then the palette folds away and the command runs
    runTimer.current = setTimeout(() => {
      onOpenChange(false);
      it.onRun?.();
    }, 260);
  };
  const back = () => {
    if (!stack.length) return;
    setDir('out');
    setStack((s) => s.slice(0, -1));
    setQuery('');
    setActive(0);
  };

  // what its primitive is told and asks for: the search field's keys and an agent's actions (see paletteBehaviour)
  const commands = useMemo(() => flat.map((m) => ({ value: m.item.id, label: m.item.label })), [flat]);
  const search = (text: string) => {
    setQuery(text);
    setActive(0);
  };
  const runAt = (i: number) => {
    if (flat[i]) enter(flat[i].item);
  };

  const optionId = (i: number) => `${id}-o${i}`;
  let index = -1;

  return (
    <PaletteParts.Root
      open={open}
      onOpenChange={onOpenChange}
      query={query}
      onQueryChange={search}
      active={active}
      onActiveChange={setActive}
      commands={commands}
      onRun={runAt}
      canGoBack={stack.length > 0}
      onBack={back}
      render={
        <dialog
          ref={dialog}
          className={['cp', className].filter(Boolean).join(' ')}
          aria-label={page ? page.label : L.title}
          data-motion={motion}
          data-theme={theme === 'auto' ? undefined : theme}
          data-icons={showIcons}
          style={{ '--cp-width': `${width}px`, '--cp-radius': `${radius}px`, ...colorVars(colors), ...style } as CSSProperties}
          onCancel={(e) => {
            e.preventDefault();
            onOpenChange(false);
          }}
          onClick={(e) => {
            if (e.target === dialog.current) onOpenChange(false);
          }}
        >
          <div className="cp-search">
            {page ? (
              <button type="button" className="cp-back" onClick={back} aria-label={L.back}>
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M10 3.5L5.5 8l4.5 4.5" />
                </svg>
                <span>{page.label}</span>
              </button>
            ) : (
              <svg className="cp-glass" viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="7" cy="7" r="4.5" />
                <path d="M10.5 10.5L14 14" />
              </svg>
            )}
            <PaletteParts.Input render={
              <input
                ref={input}
                className="cp-input"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                placeholder={page?.placeholder ?? L.placeholder}
                role="combobox"
                aria-expanded="true"
                aria-controls={`${id}-list`}
                aria-activedescendant={current ? optionId(Math.min(active, flat.length - 1)) : undefined}
                aria-autocomplete="list"
                autoComplete="off"
                spellCheck={false}
              />
            } />
          </div>

          <div className="cp-body">
            <div
              ref={list}
              key={`${stack.length}-${page?.id ?? 'root'}`}
              className="cp-list"
              id={`${id}-list`}
              role="listbox"
              aria-label={page ? page.label : L.title}
              data-dir={dir}
            >
              <span ref={glide} className="cp-glide" aria-hidden="true" data-hidden="" />
              {groups.map((g, gi) => {
                const gid = `${id}-g${gi}`;
                return (
                  <div key={g.name || 'top'} role="group" aria-labelledby={g.name ? gid : undefined} className="cp-group">
                    {g.name && (
                      <div className="cp-group-name" id={gid} role="presentation">
                        {g.name}
                      </div>
                    )}
                    {g.rows.map((m) => {
                      index += 1;
                      const i = index;
                      return (
                        <div
                          key={m.item.id}
                          id={optionId(i)}
                          data-index={i}
                          role="option"
                          aria-selected={i === Math.min(active, flat.length - 1)}
                          className="cp-row"
                          data-ran={ran === m.item.id || undefined}
                          style={{ '--i': Math.min(i, 8) } as CSSProperties}
                          onPointerMove={() => i !== active && setActive(i)}
                          onClick={() => enter(m.item)}
                        >
                          {showIcons && (
                            <span className="cp-icon" aria-hidden="true">
                              {m.item.icon}
                            </span>
                          )}
                          <span className="cp-label">
                            <Label text={m.item.label} hits={m.hits} />
                          </span>
                          {m.item.items?.length ? (
                            <svg className="cp-more" viewBox="0 0 16 16" aria-hidden="true">
                              <path d="M6 3.5L10.5 8 6 12.5" />
                            </svg>
                          ) : m.item.hint ? (
                            <span className="cp-hint">{m.item.hint}</span>
                          ) : null}
                          <svg className="cp-tick" viewBox="0 0 16 16" aria-hidden="true">
                            <path pathLength={1} d="M3.5 8.5l3 3L12.5 5" />
                          </svg>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
              {!flat.length && (
                <div className="cp-empty">
                  <p>{L.empty(query.trim())}</p>
                  <p className="cp-empty-hint">{L.emptyHint}</p>
                </div>
              )}
            </div>
          </div>

          {showFooter && (
            <div className="cp-foot" aria-hidden="true">
              <span>
                <kbd>{keyIcon.up}</kbd>
                <kbd>{keyIcon.down}</kbd>
              </span>
              <span>
                <kbd>{keyIcon.enter}</kbd> {current?.item.items?.length ? L.open : L.run}
              </span>
              <span>
                <kbd>esc</kbd> {L.close}
              </span>
            </div>
          )}
          <span className="cp-sr" role="status" aria-live="polite">
            {open ? L.results(flat.length) : ''}
          </span>
        </dialog>
    } />
  );
}
