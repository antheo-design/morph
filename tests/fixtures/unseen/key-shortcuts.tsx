import { useEffect, useEffectEvent, useState } from 'react';

function useHotkey(key: string, run: () => void, opts: { ctrl?: boolean } = {}) {
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key.toLowerCase() === key && !!opts.ctrl === (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      run();
    }
  });
  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function Shortcuts() {
  const [help, setHelp] = useState(false);
  const [saves, setSaves] = useState(0);
  useHotkey('?', () => setHelp((h) => !h));
  useHotkey('s', () => setSaves((n) => n + 1), { ctrl: true });
  return (
    <div className="p-4">
      <p>Press <kbd className="rounded border bg-gray-50 px-1 font-mono text-xs">Ctrl</kbd> + <kbd className="rounded border bg-gray-50 px-1 font-mono text-xs">S</kbd> to save. Saved {saves} times.</p>
      <button onClick={() => setHelp((h) => !h)}>{help ? 'Close help' : 'Show help'}</button>
      {help && <pre className="mt-2 rounded bg-gray-900 p-3 text-xs text-gray-100">{'?       this help\nCtrl+S  save'}</pre>}
    </div>
  );
}
