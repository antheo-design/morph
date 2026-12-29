import type { FormSource } from '../../src/form/types.js';

/** A React component and what a good conversion makes of it: the fault tests plant their faults in the second one. */
export interface Sample {
  name: string;
  source: Exclude<FormSource, 'react'>;
  react: string;
  output: string;
}

export const SAMPLES: Sample[] = [
  {
    name: 'a switch that is controlled or keeps its own state',
    source: 'vue',
    react: `
  import { cn } from '@/lib/utils'
  component Switch({ checked, defaultChecked = false, disabled, label, className, onCheckedChange }: { checked?: boolean; defaultChecked?: boolean; disabled?: boolean; label: string; className?: string; onCheckedChange?: (v: boolean) => void })
  cell inner: boolean = defaultChecked
  derived on = checked ?? inner
  function toggle = () => {
    if (disabled) return;
    $write(inner, !on);
    onCheckedChange?.(!on);
  }
  view <button type="button" role="switch" aria-checked={on} disabled={disabled} class={cn('track', on && 'track-on', className)} on:click={toggle}><span class="thumb rounded"/>{label}</button>`,
    output: `
  import { cn } from '@/lib/utils'
  component Switch({ checked, defaultChecked = false, disabled, label, className, onCheckedChange }: { checked?: boolean; defaultChecked?: boolean; disabled?: boolean; label: string; className?: string; onCheckedChange?: (v: boolean) => void })
  cell inner: boolean = defaultChecked
  memo on = checked ?? inner
  function toggle = () => {
    if (disabled) return;
    const next = !on;
    $write(inner, next);
    onCheckedChange?.(next);
  }
  view <button type="button" role="switch" aria-checked={on} disabled={disabled} class={cn('track', on && 'track-on', className)} on:click={toggle}><span class="thumb rounded"/>{label}</button>`,
  },
  {
    name: 'a menu that closes on a press outside and on Escape',
    source: 'vue',
    react: `
  component Menu({ label, items, onSelect }: { label: string; items: { id: string; name: string; off?: boolean }[]; onSelect?: (id: string) => void })
  cell open = false
  cell active = 0
  element root
  element trigger
  function close = () => {
    $write(open, false);
    trigger.current?.focus();
  }
  function pick = (id) => {
    onSelect?.(id);
    close();
  }
  effect after [open] {
    if (!open) return;
    const down = (e) => { if (!root.current?.contains(e.target)) $write(open, false); };
    document.addEventListener('pointerdown', down);
    return () => document.removeEventListener('pointerdown', down);
  }
  view <div ref={root} class="menu" on:keydown={(e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); $write(active, Math.min($latest(active) + 1, items.length - 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); $write(active, Math.max($latest(active) - 1, 0)); }
    }}>
      <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={open} on:click={() => $write(open, !open)}>{label}</button>
      {open && <ul role="menu">{items.map((item, i) => <li key={item.id} role="menuitem" data-active={i === active} aria-disabled={item.off || undefined} on:click={() => { if (!item.off) pick(item.id) }}>{item.name}</li>)}</ul>}
    </div>`,
    output: `
  component Menu({ label, items, onSelect }: { label: string; items: { id: string; name: string; off?: boolean }[]; onSelect?: (id: string) => void })
  cell open = false
  cell active = 0
  element root
  element trigger
  function close = () => {
    $write(open, false);
    trigger.current?.focus();
  }
  function pick = (id) => {
    onSelect?.(id);
    close();
  }
  effect after [open] {
    if (!open) return;
    const down = (e) => { if (!root.current?.contains(e.target)) $write(open, false); };
    document.addEventListener('pointerdown', down);
    return () => document.removeEventListener('pointerdown', down);
  }
  view <div ref={root} class="menu" on:keydown={(e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); $write(active, Math.min(active + 1, items.length - 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); $write(active, Math.max(active - 1, 0)); }
    }}>
      <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={open} on:click={() => $write(open, !open)}>{label}</button>
      {open ? <ul role="menu">{items.map((item, i) => <li key={item.id} role="menuitem" data-active={i === active} aria-disabled={item.off || undefined} on:click={() => { if (!item.off) pick(item.id) }}>{item.name}</li>)}</ul> : null}
    </div>`,
  },
  {
    name: 'a notice that goes away by itself',
    source: 'svelte',
    react: `
  component Notice({ title, tone = 'info', duration = 4000, onDismiss, children }: { title: string; tone?: 'info' | 'error'; duration?: number; onDismiss?: () => void; children?: ReactNode })
  cell shown = true
  cell paused = false
  function dismiss = () => {
    $write(shown, false);
    onDismiss?.();
  }
  effect after [shown, paused, duration, onDismiss] {
    if (!shown || paused) return;
    const timer = setTimeout(() => { $write(shown, false); onDismiss?.(); }, duration);
    return () => clearTimeout(timer);
  }
  view shown ? <section role={tone === 'error' ? 'alert' : 'status'} class="notice shadow" style={{ width: 320, opacity: paused ? 1 : 0.9 }} on:mouseenter={() => $write(paused, true)} on:mouseleave={() => $write(paused, false)}>
      <strong>{title}</strong>
      <div class="body">{children}</div>
      <button type="button" aria-label="Dismiss" on:click={(e) => { e.stopPropagation(); dismiss(); }}>x</button>
    </section> : null`,
    output: `
  component Notice({ title, tone = 'info', duration = 4000, onDismiss, children }: { title: string; tone?: 'info' | 'error'; duration?: number; onDismiss?: () => void; children?: ReactNode })
  cell shown = true
  cell paused = false
  function dismiss = () => {
    $write(shown, false);
    onDismiss?.();
  }
  effect after [shown, paused, duration, onDismiss] {
    if (!shown || paused) return;
    const timer = setTimeout(() => { $write(shown, false); onDismiss?.(); }, duration);
    return () => clearTimeout(timer);
  }
  view shown ? <section role={tone === 'error' ? 'alert' : 'status'} class="notice shadow" style={{ width: '320px', opacity: paused ? 1 : 0.9 }} on:mouseenter={() => $write(paused, true)} on:mouseleave={() => $write(paused, false)}>
      <strong>{title}</strong>
      <div class="body">{children}</div>
      <button type="button" aria-label="Dismiss" on:click-stop={dismiss}>x</button>
    </section> : null`,
  },
  {
    name: 'a list of tasks with a form',
    source: 'vue',
    react: `
  component Tasks({ initial, limit = 20, onChange }: { initial: { id: number; text: string; done: boolean }[]; limit?: number; onChange?: (all: { id: number; text: string; done: boolean }[]) => void })
  cell tasks = initial
  cell text = ''
  box last = 100
  derived left = tasks.filter((x) => !x.done).length
  function commit = (next) => {
    $write(tasks, next);
    onChange?.(next);
  }
  function add = (e) => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean || tasks.length >= limit) return;
    last.current = last.current + 1;
    commit([...tasks, { id: last.current, text: clean, done: false }]);
    $write(text, '');
  }
  view <form class="tasks" on:submit={add}>
      <input name="task" value={text} on:input={(e) => $write(text, e.target.value)}/>
      <ul>{tasks.map((task) => <li key={task.id}><label><input type="checkbox" checked={task.done} on:change={() => commit(tasks.map((x) => x.id === task.id ? { ...x, done: !x.done } : x))}/>{task.text}</label><button type="button" on:click={() => commit(tasks.filter((x) => x.id !== task.id))}>Remove</button></li>)}</ul>
      <p>{left} left of {tasks.length}</p>
    </form>`,
    output: `
  component Tasks({ initial, limit = 20, onChange }: { initial: { id: number; text: string; done: boolean }[]; limit?: number; onChange?: (all: { id: number; text: string; done: boolean }[]) => void })
  cell tasks = initial
  cell text = ''
  box last = 100
  memo left = tasks.filter((x) => !x.done).length
  function commit = (next) => {
    $write(tasks, next);
    onChange?.(next);
  }
  function add = () => {
    const clean = text.trim();
    if (!clean || tasks.length >= limit) return;
    last.current = last.current + 1;
    commit([...tasks, { id: last.current, text: clean, done: false }]);
    $write(text, '');
  }
  view <form class="tasks" on:submit-prevent={add}>
      <input name="task" value={text} on:input={(e) => $write(text, e.target.value)}/>
      <ul>{tasks.map((task) => <li key={task.id}><label><input type="checkbox" $controlled checked={task.done} on:change={() => commit(tasks.map((x) => x.id === task.id ? { ...x, done: !x.done } : x))}/>{task.text}</label><button type="button" on:click={() => commit(tasks.filter((x) => x.id !== task.id))}>Remove</button></li>)}</ul>
      <p>{left} left of {tasks.length}</p>
    </form>`,
  },
  {
    name: 'a search that asks a server and drops old answers',
    source: 'svelte',
    react: `
  import { find } from '@/lib/api'
  component Search({ delay = 200, onError }: { delay?: number; onError?: (e: unknown) => void })
  cell query = ''
  cell found: { id: string; title: string }[] = []
  cell busy = false
  effect after [query, delay] {
    if (!query) { $write(found, []); return; }
    let stale = false;
    $write(busy, true);
    const timer = setTimeout(async () => {
      try {
        const answer = await find(query);
        if (!stale) $write(found, answer);
      } catch (e) {
        if (!stale) $write(found, []);
      }
      if (!stale) $write(busy, false);
    }, delay);
    return () => { stale = true; clearTimeout(timer); };
  }
  view <div role="search">
      <input type="search" aria-busy={busy} value={query} on:input={(e) => $write(query, e.target.value)}/>
      {busy ? <p role="status">Searching</p> : found.length === 0 ? <p>Nothing found</p> : <ol>{found.map((hit) => <li key={hit.id}><a href={\`/item/\${hit.id}\`}>{hit.title}</a></li>)}</ol>}
    </div>`,
    output: `
  import { find } from '@/lib/api'
  component Search({ delay = 200, onError }: { delay?: number; onError?: (e: unknown) => void })
  cell query = ''
  cell found: { id: string; title: string }[] = []
  cell busy = false
  effect after [query, delay] {
    const asked = query;
    if (!asked) { $write(found, []); return; }
    let stale = false;
    $write(busy, true);
    const timer = setTimeout(async () => {
      try {
        const answer = await find(asked);
        if (!stale) $write(found, answer);
      } catch (e) {
        if (!stale) $write(found, []);
      }
      if (!stale) $write(busy, false);
    }, delay);
    return () => { stale = true; clearTimeout(timer); };
  }
  view <div role="search">
      <input type="search" aria-busy={busy} value={query} on:input={(e) => $write(query, e.target.value)}/>
      {busy ? <p role="status">Searching</p> : found.length === 0 ? <p>Nothing found</p> : <ol>{found.map((hit) => <li key={hit.id}><a href={'/item/' + hit.id}>{hit.title}</a></li>)}</ol>}
    </div>`,
  },
  {
    name: 'a number field with steps, driven by a reducer',
    source: 'angular',
    react: `
  component Stepper({ min = 0, max = 10, step = 1, label, onChange }: { min?: number; max?: number; step?: number; label: string; onChange?: (n: number) => void })
  reducer state, dispatch = (s, a) => {
    switch (a.type) {
      case 'by': return { ...s, value: s.value + a.by, moves: s.moves + 1 };
      case 'reset': return { value: a.to, moves: 0 };
      default: return s;
    }
  }, { value: 2, moves: 0 }
  function move = (by) => {
    const next = state.value + by;
    if (next < min || next > max) return;
    dispatch({ type: 'by', by });
    onChange?.(next);
  }
  view <div role="group" aria-label={label} data-moves={state.moves}>
      <button type="button" disabled={state.value - step < min} on:click={() => move(-step)}>-</button>
      <output>{state.value}</output>
      <button type="button" disabled={state.value + step > max} on:click={() => move(step)}>+</button>
      {state.moves > 0 && <button type="button" on:click={() => dispatch({ type: 'reset', to: min })}>Reset</button>}
    </div>`,
    output: `
  component Stepper({ min = 0, max = 10, step = 1, label, onChange }: { min?: number; max?: number; step?: number; label: string; onChange?: (n: number) => void })
  reducer state, dispatch = (s, a) => {
    switch (a.type) {
      case 'by': return { ...s, value: s.value + a.by, moves: s.moves + 1 };
      case 'reset': return { value: a.to, moves: 0 };
      default: return s;
    }
  }, { value: 2, moves: 0 }
  function move = (by) => {
    const next = state.value + by;
    if (next < min || next > max) return;
    dispatch({ type: 'by', by });
    onChange?.(next);
  }
  view <div role="group" aria-label={label} data-moves={state.moves}>
      <button type="button" disabled={state.value - step < min} on:click={() => move(-step)}>-</button>
      <output>{state.value}</output>
      <button type="button" disabled={state.value + step > max} on:click={() => move(step)}>+</button>
      {state.moves > 0 ? <button type="button" on:click={() => dispatch({ type: 'reset', to: min })}>Reset</button> : null}
    </div>`,
  },
  {
    name: 'a panel with a moving body, slots, a ref for the parent and a context',
    source: 'vue',
    react: `
  import { Icon } from './icon'
  context PanelContext = null
  component Panel({ open, title, footer, children, onOpenChange }: { open: boolean; title: string; footer?: ReactNode; children?: ReactNode; onOpenChange: (v: boolean) => void })
  element box
  id uid
  provide PanelContext = { open, uid }
  expose { focus: () => { box.current?.focus() }, close: () => { onOpenChange(false) } }
  effect before [open] {
    if (open) box.current?.scrollTo(0, 0);
  }
  view <Portal to="body">
      <Presence>{open && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} class="panel wide" ref={box} role="dialog" aria-labelledby={uid} tabindex={-1}>
        <h2 id={uid}><Icon name="panel" size={16}/>{title}</h2>
        <div on:click-capture={() => onOpenChange(true)}><Slot name="children"/></div>
        <footer><Slot name="footer"><button type="button" on:click={() => onOpenChange(false)}>Close</button></Slot></footer>
      </motion.div>}</Presence>
    </Portal>`,
    output: `
  import Icon from './Icon.vue'
  context PanelContext = null
  component Panel({ open, title, footer, children, onOpenChange }: { open: boolean; title: string; footer?: ReactNode; children?: ReactNode; onOpenChange: (v: boolean) => void })
  element box
  id uid
  provide PanelContext = { open, uid }
  expose { focus: () => { box.current?.focus() }, close: () => { onOpenChange(false) } }
  effect before [open] {
    if (open) box.current?.scrollTo(0, 0);
  }
  view <Portal to="body">
      <Presence>{open ? <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} class="panel wide" ref={box} role="dialog" aria-labelledby={uid} tabindex="-1">
        <h2 id={uid}><Icon name="panel" size={16}/>{title}</h2>
        <div on:click-capture={() => onOpenChange(true)}><Slot name="children"/></div>
        <footer><Slot name="footer"><button type="button" on:click={() => onOpenChange(false)}>Close</button></Slot></footer>
      </motion.div> : null}</Presence>
    </Portal>`,
  },
  {
    name: 'a field that tells its size and remembers its text',
    source: 'vue',
    react: `
  component Note({ name, rows = 3, placeholder, onSave }: { name: string; rows?: number; placeholder?: string; onSave: (text: string) => void })
  cell text = ''
  cell dirty = false
  element field
  box saves = 0
  effect after mount {
    const kept = localStorage.getItem('note:' + name);
    if (kept !== null) $write(text, kept);
  }
  effect before [text] {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = \`\${el.scrollHeight}px\`;
  }
  function save = () => {
    if (!dirty) return;
    saves.current += 1;
    localStorage.setItem('note:' + name, text);
    $write(dirty, false);
    onSave(text);
  }
  view <div class="note">
      <textarea ref={field} name={name} rows={rows} placeholder={placeholder} value={text} on:input={(e) => { $write(text, e.target.value); $write(dirty, true); }} on:keydown={(e) => { if (e.key === 's' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } }}/>
      <span>{text.length > 0 ? \`\${text.length} characters\` : 'Empty'}</span>
      <button type="button" disabled={!dirty} title={dirty ? 'Save' : undefined} on:click={save}>Save</button>
    </div>`,
    output: `
  component Note({ name, rows = 3, placeholder, onSave }: { name: string; rows?: number; placeholder?: string; onSave: (text: string) => void })
  cell text = ''
  cell dirty = false
  element field
  box saves = 0
  effect after mount {
    const kept = localStorage.getItem(\`note:\${name}\`);
    if (kept !== null) $write(text, kept);
  }
  effect before [text] {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
  }
  function save = () => {
    if (!dirty) return;
    saves.current += 1;
    localStorage.setItem('note:' + name, text);
    $write(dirty, false);
    onSave(text);
  }
  view <div class="note">
      <textarea ref={field} name={name} rows={rows} placeholder={placeholder} value={text} on:input={(e) => { $write(text, e.target.value); $write(dirty, true); }} on:keydown={(e) => { if (e.key === 's' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } }}/>
      <span>{text.length > 0 ? \`\${text.length} characters\` : 'Empty'}</span>
      <button type="button" disabled={!dirty} title={dirty ? 'Save' : undefined} on:click={save}>Save</button>
    </div>`,
  },
  {
    name: 'a disclosure kept in a hook, with a private part and helpers of the file',
    source: 'svelte',
    react: `
  import { cn } from '@/lib/utils'
  module const SIZES = { sm: 'p-1', lg: 'p-4' }
  module function initials(name) { return name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase() }
  context Density = 'lg'
  hook-def useDisclosure(initial)
  cell open = initial
  cell turns = 0
  function toggle [open] = () => {
    $write(open, !open);
    $write(turns, $latest(turns) + 1);
  }
  returns { open, turns, toggle }
  private component Badge({ name, muted = false }: { name: string; muted?: boolean })
  view <abbr class={cn('badge', muted && 'muted')} title={name}>{initials(name)}</abbr>
  component Person({ name, about, start = false }: { name: string; about: string; start?: boolean })
  uses density = Density
  id uid
  hook { open, turns, toggle } = useDisclosure(start)
  view <article class={SIZES[density]}>
      <Badge name={name} muted={!open}/>
      <button type="button" aria-expanded={open} aria-controls={uid} on:click={toggle}>{open ? 'Less' : 'More'} ({turns})</button>
      <p id={uid} hidden={!open}>{about}</p>
    </article>`,
    output: `
  import { cn } from '@/lib/utils'
  module const SIZES = { sm: 'p-1', lg: 'p-4' }
  module function initials(name) { return name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase() }
  context Density = 'lg'
  hook-def useDisclosure(initial)
  cell open = initial
  cell turns = 0
  function toggle = () => {
    const next = !open;
    $write(open, next);
    $write(turns, turns + 1);
  }
  returns { open, turns, toggle }
  component Person({ name, about, start = false }: { name: string; about: string; start?: boolean })
  uses density = Density
  id uid
  hook { open, turns, toggle } = useDisclosure(start)
  view <article class={SIZES[density]}>
      <abbr class={cn('badge', !open && 'muted')} title={name}>{initials(name)}</abbr>
      <button type="button" aria-expanded={open} aria-controls={uid} on:click={toggle}>{open ? 'Less' : 'More'} ({turns})</button>
      <p id={uid} hidden={!open}>{about}</p>
    </article>`,
  },
];
