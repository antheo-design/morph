import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type RefObject } from 'react';

export function useDebounce<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState<T>(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return debounced;
}
export function useLocalStorage<T>(key: string, initial: T): [T, (value: T | ((old: T) => T)) => void] {
  const [stored, setStored] = useState<T>(() => {
    try {
      const item = window.localStorage.getItem(key);
      return item ? (JSON.parse(item) as T) : initial;
    } catch { return initial; }
  });
  const setValue = useCallback((value: T | ((old: T) => T)) => {
    setStored((old) => {
      const next = value instanceof Function ? value(old) : value;
      window.localStorage.setItem(key, JSON.stringify(next));
      return next;
    });
  }, [key]);
  return [stored, setValue];
}
export function useToggle(initial = false): [boolean, () => void] {
  return useReducer((on: boolean) => !on, initial);
}
export function useInterval(callback: () => void, delay: number | null) {
  const saved = useRef(callback);
  useLayoutEffect(() => { saved.current = callback; }, [callback]);
  useEffect(() => {
    if (delay === null) return;
    const id = setInterval(() => saved.current(), delay);
    return () => clearInterval(id);
  }, [delay]);
}
export function useOnClickOutside<T extends HTMLElement>(ref: RefObject<T | null>, handler: (event: MouseEvent | TouchEvent) => void) {
  useEffect(() => {
    const listener = (event: MouseEvent | TouchEvent) => {
      if (!ref.current || ref.current.contains(event.target as Node)) return;
      handler(event);
    };
    document.addEventListener('mousedown', listener);
    document.addEventListener('touchstart', listener);
    return () => { document.removeEventListener('mousedown', listener); document.removeEventListener('touchstart', listener); };
  }, [ref, handler]);
}
export function useEventListener<K extends keyof WindowEventMap>(name: K, handler: (event: WindowEventMap[K]) => void, element: Window | HTMLElement = window) {
  const saved = useRef(handler);
  useEffect(() => { saved.current = handler; }, [handler]);
  useEffect(() => {
    const listener = (event: Event) => saved.current(event as WindowEventMap[K]);
    element.addEventListener(name, listener);
    return () => element.removeEventListener(name, listener);
  }, [name, element]);
}
export function useHover<T extends HTMLElement>(): [RefObject<T | null>, boolean] {
  const [on, setOn] = useState(false);
  const ref = useRef<T>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const over = () => setOn(true);
    const out = () => setOn(false);
    node.addEventListener('mouseenter', over);
    node.addEventListener('mouseleave', out);
    return () => { node.removeEventListener('mouseenter', over); node.removeEventListener('mouseleave', out); };
  }, []);
  return [ref, on];
}
export function useOnline() {
  return useSyncExternalStore((change) => {
    window.addEventListener('online', change);
    window.addEventListener('offline', change);
    return () => { window.removeEventListener('online', change); window.removeEventListener('offline', change); };
  }, () => navigator.onLine, () => true);
}
interface State<T> { data?: T; error?: Error; loading: boolean }
type Action<T> = { type: 'loading' } | { type: 'done'; data: T } | { type: 'failed'; error: Error };
export function useFetch<T = unknown>(load: () => Promise<T>, deps: string): State<T> {
  const cancelled = useRef(false);
  const start: State<T> = { loading: true };
  const [state, dispatch] = useReducer((old: State<T>, action: Action<T>): State<T> => {
    switch (action.type) {
      case 'loading': return { ...start };
      case 'done': return { loading: false, data: action.data };
      case 'failed': return { loading: false, error: action.error };
      default: return old;
    }
  }, start);
  useEffect(() => {
    cancelled.current = false;
    dispatch({ type: 'loading' });
    load().then((data) => { if (!cancelled.current) dispatch({ type: 'done', data }); }, (error: Error) => { if (!cancelled.current) dispatch({ type: 'failed', error }); });
    return () => { cancelled.current = true; };
  }, [deps]);
  return state;
}

export function Notes() {
  const [text, setText] = useState('');
  const slow = useDebounce(text, 20);
  const [saved, setSaved] = useLocalStorage<string[]>('notes-hooks', []);
  const [open, toggle] = useToggle();
  const box = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(0);
  useOnClickOutside(box, () => setAway((n) => n + 1));
  return (
    <div>
      <div ref={box}><input aria-label="Note" value={text} onChange={(e) => setText(e.target.value)} /></div>
      <p>{slow}</p>
      <button onClick={() => setSaved((old) => [...old, text])}>Save</button>
      <button onClick={() => setSaved([])}>Clear</button>
      <button onClick={toggle}>{open ? 'Hide' : 'Show'}</button>
      {open && <ul>{saved.map((note, i) => <li key={i}>{note}</li>)}</ul>}
      <i>{saved.length} {away}</i>
    </div>
  );
}
export function Watch() {
  const [count, setCount] = useState(0);
  const [running, setRunning] = useState(false);
  const [keys, setKeys] = useState('');
  const online = useOnline();
  const [ref, hovered] = useHover<HTMLParagraphElement>();
  useInterval(() => setCount(count + 1), running ? 5 : null);
  useEventListener('keydown', (event) => setKeys(keys + event.key));
  return (
    <div>
      <p ref={ref}>{hovered ? 'over' : 'out'} {online ? 'online' : 'offline'} {keys}</p>
      <button onClick={() => setRunning(!running)}>{running ? 'Stop' : 'Start'}</button>
      <b>{count > 0 ? 'counting' : 'still'}</b>
    </div>
  );
}
const people: Record<string, { name: string }> = { a: { name: 'Ada' }, b: { name: 'Bob' } };
export function Person() {
  const [id, setId] = useState('a');
  const { data, error, loading } = useFetch(() => (people[id] ? Promise.resolve(people[id]) : Promise.reject(new Error('nobody'))), id);
  const label = useMemo(() => (loading ? 'Loading' : error ? error.message : data?.name.toUpperCase()), [loading, error, data]);
  return <div><p>{label}</p>{['a', 'b', 'c'].map((k) => <button key={k} onClick={() => setId(k)}>{k}</button>)}</div>;
}
