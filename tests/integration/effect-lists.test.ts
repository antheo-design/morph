import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NO_PAGE } from '../readers/page.js';
import { converted, sameAsReact } from './same-as-react.js';

/** An effect starts again when a value in its list is another one, not when the object it is read from is. */
const effect = (deps: string): string => `import { useEffect, useState } from 'react';
export default function T({ onLog }: { onLog: (said: string) => void }) {
  const [user, setUser] = useState({ id: 1, seen: 0 });
  useEffect(() => {
    onLog('start ' + user.id);
  }, [${deps}]);
  return <div><button onClick={() => setUser({ ...user, seen: user.seen + 1 })}>seen {user.seen}</button><button onClick={() => setUser({ ...user, id: user.id + 1 })}>id {user.id}</button></div>;
}
`;
const LISTS: Record<string, string> = {
  'a field of an object in state': effect('user.id'),
  'what is worked out from it': effect('user.id > 2'),
  'two fields, one behind a question mark': effect('user.id, user?.seen'),
  'the object itself': effect('user'),
  'a layout effect below, with a list of something made between': `import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
export default function T({ onLog }: { onLog: (said: string) => void }) {
  const [n, setN] = useState(0);
  useEffect(() => { onLog('effect ' + n); }, [n]);
  const rows = useMemo(() => Array.from({ length: n % 3 }, (_, i) => i), [n]);
  useLayoutEffect(() => { onLog('layout ' + rows.length); }, [rows.length]);
  return <button onClick={() => setN(n + 3)}>{rows.length}</button>;
}
`,
  'a prop the parent reads from an object': `import { useEffect, useState } from 'react';
function Child({ id, onLog }: { id: number; onLog: (said: string) => void }) {
  useEffect(() => {
    onLog('start ' + id);
    return () => onLog('stop ' + id);
  }, [id]);
  return <p>{id}</p>;
}
export default function T({ onLog }: { onLog: (said: string) => void }) {
  const [user, setUser] = useState({ id: 1, seen: 0 });
  return <div><Child id={user.id} onLog={onLog} /><button onClick={() => setUser({ ...user, seen: user.seen + 1 })}>seen {user.seen}</button><button onClick={() => setUser({ ...user, id: user.id + 1 })}>id {user.id}</button></div>;
}
`,
};
/** What a cleanup tells the parent has to arrive, also when the component goes away. */
const leaving = (body: string, before = ''): string => `import { useEffect, useState } from 'react';
export default function T({ onLog }: { onLog: (said: string) => void }) {
  const [n, setN] = useState(0);
  ${before}
  useEffect(() => {
    ${body}
  }, [n]);
  return <button onClick={() => setN(n + 1)}>{n}</button>;
}
`;
const CLEANUPS: Record<string, string> = {
  'an arrow that tells the parent': leaving("return () => onLog('stop ' + n);"),
  'a function of the effect': leaving("const stop = () => onLog('stop');\n    return stop;"),
  'a function of the component, called by another': leaving('return () => stop();', "const say = (said: string) => onLog(said);\n  function stop() { say('stop ' + n); }"),
  'one called cleanup, once': `import { useEffect } from 'react';
export default function T({ onLog }: { onLog: (said: string) => void }) {
  useEffect(() => {
    onLog('start');
    const cleanup = () => onLog('stop');
    return cleanup;
  }, []);
  return <p>here</p>;
}
`,
  'one called cleanup, with another called onCleanup': leaving("const onCleanup = (said: string) => onLog(said);\n    const cleanup = () => onCleanup('stop');\n    return cleanup;"),
  'one for each case': leaving("const a = () => onLog('a');\n    const b = () => onLog('b');\n    switch (n % 2) {\n      case 0: return a;\n      default: return b;\n    }"),
  'a hook that is given the function': `import { useEffect, useState } from 'react';
function useLeaving(id: number, onLeave: (said: string) => void) {
  useEffect(() => () => onLeave('left ' + id), [id]);
}
export default function T({ onLog }: { onLog: (said: string) => void }) {
  const [n, setN] = useState(0);
  useLeaving(n, onLog);
  return <button onClick={() => setN(n + 1)}>{n}</button>;
}
`,
  'a hook that keeps the newest function': `import { useEffect, useRef, useState } from 'react';
function useLeaving({ onLeave }: { onLeave: () => void }) {
  const newest = useRef(onLeave);
  useEffect(() => { newest.current = onLeave; });
  useEffect(() => () => newest.current(), []);
}
export default function T({ onLog }: { onLog: (said: string) => void }) {
  const [n, setN] = useState(0);
  useLeaving({ onLeave: () => onLog('left at ' + n) });
  return <button onClick={() => setN(n + 1)}>{n}</button>;
}
`,
  'a child that is given a function of its parent': `import { useEffect, useState } from 'react';
function Child({ onGone }: { onGone: (said: string) => void }) {
  useEffect(() => () => onGone('gone'), []);
  return <i>here</i>;
}
export default function T({ onLog }: { onLog: (said: string) => void }) {
  const [n, setN] = useState(0);
  return <p><button onClick={() => setN(n + 1)}>{n}</button>{n % 2 === 0 && <Child onGone={(said) => onLog(said + '!')} />}</p>;
}
`,
  'only sometimes': leaving("return n > 0 ? () => { onLog('stop'); } : undefined;"),
};

describe('an effect starts and stops when it does in React', () => {
  for (const [name, code] of Object.entries({ ...LISTS, ...CLEANUPS })) {
    it(name, { skip: NO_PAGE }, () => sameAsReact(code));
  }

  it('and what is only taken off again stays an output of Angular', async () => {
    const code = `import { useEffect } from 'react';
export default function T({ onClose, onLog }: { onClose: () => void; onLog: (said: string) => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const id = setInterval(() => onLog('still here'), 1000);
    document.addEventListener('keydown', onKey);
    return () => {
      clearInterval(id);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose, onLog]);
  return <p>here</p>;
}
`;
    const { targets } = await converted(code, ['angular']);
    const [file] = targets[0]!.files;
    assert.match(file!.contents, /close = output<void>\(\)/);
    assert.match(file!.contents, /log = output<string>\(\)/);
  });
});
