import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileFile } from '../../src/pipeline.js';
import { prove } from '../../src/proof/index.js';
import { readReact } from '../../src/readers/react/index.js';
import { readVue } from '../../src/readers/vue/index.js';
import type { CompileResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';
import { NO_PAGE } from '../readers/page.js';
import { CALLED, load, play, type Run } from '../readers/side-by-side.js';
import { plainly as comparable, playVue } from '../readers/vue/beside.js';

/**
 * A function of a render keeps the values of that render, whatever it sets and however long it waits. Each component
 * here reads something late in its own way. Proof must find the Vue file the same, and the two are run side by side.
 */
const HEAD = `import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
type Props = { onLog: (said: unknown) => void; label: string; value?: number };
`;
/** A component that shows `a` and `b`, with a button that runs `body`. */
const press = (body: string, before = '', async = ''): string => `${HEAD}export default function T({ onLog, label, value = 1 }: Props) {
  const [a, setA] = useState(0);
  const [b, setB] = useState(10);
${before}  const go = ${async}() => { ${body} };
  return <p><button onClick={go}>{a} {b} {label} {value}</button><button onClick={() => setB(b + 1)}>more</button></p>;
}
`;
const effect = (body: string, deps: string): string => press('setA(a + 1);', `  useEffect(() => { ${body} }, [${deps}]);\n`);

const LATE: Record<string, string> = {
  'after setting it': press('setA(a + 1); onLog(a);'),
  'set twice from the same value': press('setA(a + 1); setA(a + 1);'),
  'in an updater of another state': press('setA(a + 5); setB((n) => n + a);'),
  'after a branch that may have set it': press('if (b > 10) setA(a + 4); onLog(a);'),
  'at the start of the next round of a loop': press('for (let i = 0; i < 3; i++) { onLog(a); setA(a + i); }'),
  'in a loop over a list': press('[1, 2].forEach((n) => { setA(a + n); onLog(a); });'),
  'after a switch': press('switch (b % 2) { case 0: setA(a + 1); break; default: setB(b + 2); } onLog({ a, b });'),
  'after a try that set it': press("try { setA(a + 1); if (b > 11) throw new Error('no'); } catch { onLog(a); } finally { onLog([a, b]); }"),
  'through a computed value': press('setA(a + 1); onLog(sum);', '  const sum = a + b;\n'),
  'through a memo': press('setB(b + 1); onLog(sum);', '  const sum = useMemo(() => ({ of: a + b }), [a, b]);\n'),
  'after waiting': press('await Promise.resolve(); onLog([a, label]); setA(a + 1);', '', 'async '),
  'in a timer': press('setTimeout(() => onLog(a), 100); setA(a + 1);'),
  'in what a promise calls': press('void Promise.resolve().then(() => onLog(a)); setA(a + 1);'),
  'in a function that it calls': press('setA(a + 1); tell();', '  const tell = () => onLog(a);\n'),
  'in a function that takes something, called twice': press('tell(1); setA(a + 1); tell(2);', '  const tell = (n: number, more?: string) => onLog([n, a, more]);\n'),
  'through two functions': press('setA(a + 1); outer();', '  const inner = () => onLog(a);\n  const outer = () => inner();\n'),
  'in a function a timer is given': press('setTimeout(tell, 100); setA(a + 1);', '  const tell = () => onLog([a, label]);\n'),
  'in a function a promise is given, that is also called': press('void Promise.resolve().then(tell); setA(a + 1); tell();', '  const tell = () => onLog(a);\n'),
  'after a function that sets it': press('bump(); onLog(a);', '  const bump = () => setA(a + 1);\n'),
  'in a callback': press('save();', '  const save = useCallback(() => { setA(a + 1); onLog(a); }, [a, onLog]);\n'),
  'in the timer of an effect': effect('const id = setTimeout(() => onLog([a, b]), 100); return () => clearTimeout(id);', 'a'),
  'in a timer of an effect that nothing stops': effect('setTimeout(() => onLog(a), 300);', 'a'),
  'in the cleanup of an effect': effect("onLog(`in ${a}`); return () => onLog(`out ${a}`);", 'a'),
  'in a cleanup that runs once': effect('return () => onLog(a);', ''),
  'after an effect set it': effect('setB(a * 2); onLog(b);', 'a'),
  'a test that says what it is': `${HEAD}export default function T({ onLog }: Props) {
  const [pick, setPick] = useState<string | null>(null);
  const go = () => {
    if (!pick) { setPick('x'); return; }
    setPick(null);
    onLog(pick.toUpperCase());
  };
  return <button onClick={go}>{pick ?? 'none'}</button>;
}
`,
  'in a list, through a value of the row': `${HEAD}const ROWS = [{ id: 1 }, { id: 2 }];
export default function T({ onLog }: Props) {
  const [on, setOn] = useState<number | null>(null);
  return (
    <ul>
      {ROWS.map((r) => {
        const active = r.id === on;
        return <li key={r.id} className={active ? 'on' : 'off'} onClick={() => { setOn(r.id); if (!active) onLog(on); }}>{r.id}</li>;
      })}
    </ul>
  );
}
`,
  'a reducer': `${HEAD}export default function T({ onLog }: Props) {
  const [n, add] = useReducer((all: number, by: number) => all + by, 0);
  return <button onClick={() => { add(2); onLog(n); }}>{n}</button>;
}
`,
  'what a hook gives': `${HEAD}function useBox() {
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen(!open);
  return { open, toggle };
}
export default function T({ onLog }: Props) {
  const { open, toggle } = useBox();
  return <button onClick={() => { toggle(); onLog(open); }}>{String(open)}</button>;
}
`,
};

/** What needs nothing: the output must say it as plainly as before. */
const PLAIN: Record<string, string> = {
  'before setting it': press('onLog(a); setA(a + 1);'),
  'another state': press('setA(a + 1); onLog(b);'),
  'an updater of its own': press('setA((n) => n + 1); setA((n) => n + 1);'),
  'a function a timer is given, that reads nothing': press('setTimeout(later, 100);', '  const later = () => setA((n) => n + 1);\n'),
  'an updater in a timer': press('setTimeout(() => setA((n) => n + 1), 100);'),
  'a branch that returns': press('if (a > 2) { setA(0); return; } onLog(a);'),
};
const CLOSE = "  const close = useCallback(() => { setA(0); if (a > 0) onLog(['closed', a]); }, [a, onLog]);\n";
const RINGS = 'setA(a + 1);';
/** `close` is a button's as well, so it cannot be given the values it reads. */
const withListeners = (cases: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(cases).map(([name, code]) => [
  name,
  `${code.replace('<p>', code.includes('box') ? '<p ref={box}>' : '<p>').replace('<button onClick={() => setB(b + 1)}>more</button>', `<button onClick={() => document.dispatchEvent(new Event('ring'))}>ring</button>${code.includes('close') ? '<button onClick={close}>close</button>' : ''}`)}
function listen(then: () => void) {
  document.addEventListener('ring', then);
  return () => document.removeEventListener('ring', then);
}
`,
]));
/** What an effect puts on the page and takes off again. */
const TAKEN_BACK = withListeners({
  'a listener that is taken off': press(RINGS, `${CLOSE}  useEffect(() => { const type = (e: Event) => { if (e.type === 'ring') close(); }; document.addEventListener('ring', type); return () => document.removeEventListener('ring', type); }, [close]);\n`),
  'a listener that is the function itself': press(RINGS, `${CLOSE}  useEffect(() => { document.addEventListener('ring', close, true); return () => { document.removeEventListener('ring', close, true); }; }, [close]);\n`),
  'a listener of an effect that starts at every render': press(RINGS, "  const close = () => { setA(0); if (a > 0) onLog(['closed', a]); };\n  useEffect(() => { function ring() { close(); } document.addEventListener('ring', ring); return () => document.removeEventListener('ring', ring); });\n"),
  'a listener that reads by itself': press(RINGS, "  useEffect(() => { const ring = () => onLog(['rang', a]); document.addEventListener('ring', ring); return () => document.removeEventListener('ring', ring); }, [a, onLog]);\n"),
  'an observer that is ended': press('setA(a + 1);', "  const box = useRef<HTMLParagraphElement>(null);\n  useEffect(() => { const seen = new ResizeObserver(() => onLog(a)); if (box.current) seen.observe(box.current); return () => seen.disconnect(); }, [a, onLog]);\n"),
  'what a call gives back ends it': press(RINGS, `${CLOSE}  useEffect(() => { const off = listen(() => close()); return off; }, [close]);\n`),
});
/** The same with one thing missing, so that the listener may read a later value after all. */
const LEFT_ON = withListeners({
  'nothing takes it off': press(RINGS, `${CLOSE}  useEffect(() => { const ring = () => close(); document.addEventListener('ring', ring); }, [close]);\n`),
  'another event is taken off': press(RINGS, `${CLOSE}  useEffect(() => { const ring = () => close(); document.addEventListener('ring', ring); return () => document.removeEventListener('sing', ring); }, [close]);\n`),
  'a timer is given it too': press(RINGS, `${CLOSE}  useEffect(() => { const ring = () => close(); setTimeout(ring, 100); document.addEventListener('ring', ring); return () => document.removeEventListener('ring', ring); }, [close]);\n`),
  'it waits before it reads': press(RINGS, `${CLOSE}  useEffect(() => { const ring = async () => { await Promise.resolve(); close(); }; document.addEventListener('ring', ring); return () => document.removeEventListener('ring', ring); }, [close]);\n`),
});
/** What an effect stops and starts anew when a value changes: what it runs never sees the value of a later render. */
const RESTARTED: Record<string, string> = {
  'a function given to the timer of an effect': press('setA(a + 1);', '  const tell = useCallback(() => onLog([a, label]), [a, label, onLog]);\n  useEffect(() => { const id = setTimeout(tell, 100); return () => clearTimeout(id); }, [tell]);\n'),
  'by its values': press('setA(a + 1);', '  const tell = () => onLog(a);\n  useEffect(() => { const id = setTimeout(tell, 100); return () => clearTimeout(id); }, [a, onLog]);\n'),
  'a loop of frames that takes the time': press(
    'setA(a + 1);',
    `  const frame = useRef<number | null>(null);
  const left = useRef(3);
  const draw = useCallback((time: number) => {
    if (typeof time === 'number' && left.current-- > 0) onLog([a, b]);
    frame.current = left.current > 0 ? null : frame.current;
    if (left.current > 0) frame.current = requestAnimationFrame(draw);
  }, [a, b, onLog]);
  useEffect(() => {
    if (b > 11) return;
    left.current = 3;
    frame.current = requestAnimationFrame(draw);
    return () => { if (frame.current !== null) cancelAnimationFrame(frame.current); };
  }, [draw, b]);
`,
  ),
};
/** The same shapes with one thing missing, so that the timer may run late after all. */
const LEFT_TO_RUN: Record<string, string> = {
  'nothing stops it': press('setA(a + 1);', '  const tell = (n?: number) => onLog([a, n]);\n  useEffect(() => { setTimeout(tell, 100); }, [tell]);\n'),
  'it is not started anew for the value it reads': press('setA(a + 1);', '  const tell = (n?: number) => onLog([a, n]);\n  useEffect(() => { const id = setTimeout(tell, 100); return () => clearTimeout(id); }, [b]);\n'),
  'one way out leaves it to run': press('setA(a + 1);', '  const tell = (n?: number) => onLog([a, n]);\n  useEffect(() => { const id = setTimeout(tell, 100); if (b > 10) return; return () => clearTimeout(id); }, [tell, b]);\n'),
  'something else says whether it is stopped': press('setA(a + 1);', '  const tell = (n?: number) => onLog([a, n]);\n  useEffect(() => { const id = setTimeout(tell, 100); return () => { if (b > 10) clearTimeout(id); }; }, [tell, b]);\n'),
};
/** Played like the others, but not proved yet: Proof does not follow these that far. */
const LEFT_AT_ONCE = press('for (const n of [1, 2]) { if (n > a) { setA(n); break; } onLog(n); }');
const WAITS_IN_A_TIMER = press('later(); setA(a + 1);', '  const save = async () => { onLog(a); await Promise.resolve(); setB(a); };\n  const later = () => { setTimeout(save, 50); };\n');

async function converted(code: string): Promise<CompileResult> {
  const project = tempProject({ 'T.tsx': code });
  try {
    return await compileFile(project.file('T.tsx'), { root: project.dir, targets: ['vue', 'svelte', 'angular'], typecheck: false });
  } finally {
    project.remove();
  }
}
const filesOf = (result: CompileResult, target: string): Record<string, string> => Object.fromEntries((result.targets.find((x) => x.target === target)?.files ?? []).map((f) => [f.path, f.contents]));
const PROPS = { onLog: CALLED, label: 'one', value: 2 };

async function inReact(code: string): Promise<Run> {
  const module = await load(code, 'T.tsx', null);
  return comparable(await play(module.default, PROPS, 24));
}
const inVue = async (files: Record<string, string>): Promise<Run> => comparable(await playVue({ files, main: 'T.vue', props: PROPS, actions: 24 }));

describe('values of a render, read late', () => {
  for (const [name, code] of Object.entries({ ...LATE, ...PLAIN })) {
    it(name, { skip: NO_PAGE }, async () => {
      const result = await converted(code);
      const vue = filesOf(result, 'vue');
      assert.deepEqual(result.targets.map((x) => [x.target, x.validated, x.diagnostics.filter((d) => d.code === 'late-read')]), [['vue', true, []], ['svelte', true, []], ['angular', true, []]]);

      const units = Object.keys(vue).filter((f) => /\.(vue|ts)$/.test(f)).map((file) => readVue({ file, code: vue[file]!, files: new Map(Object.entries(vue)) }));
      const reports = prove([readReact({ file: 'T.tsx', code, files: new Map([['T.tsx', code]]) })], units);
      assert.deepEqual(reports.flatMap((r) => r.obligations.filter((o) => o.verdict !== 'proved').map((o) => `${o.id}: ${o.verdict}, ${o.reason}`)), [], vue['T.vue']);

      assert.deepEqual(await inVue(vue), await inReact(code), vue['T.vue']);
    });
  }

  it('a loop left at once', { skip: NO_PAGE }, async () => {
    assert.deepEqual(await inVue(filesOf(await converted(LEFT_AT_ONCE), 'vue')), await inReact(LEFT_AT_ONCE));
  });

  it('in a function that waits, given to a timer by another', { skip: NO_PAGE }, async () => {
    const vue = filesOf(await converted(WAITS_IN_A_TIMER), 'vue');
    assert.match(vue['T.vue']!, /setTimeout\(\(\) => save\(onLogNow, aNow\), 50\)/);
    assert.deepEqual(await inVue(vue), await inReact(WAITS_IN_A_TIMER));
  });

  it('says nothing more where nothing is late', async () => {
    for (const [name, code] of Object.entries({ ...PLAIN, 'a loop left at once': LEFT_AT_ONCE })) {
      const result = await converted(code);
      for (const target of ['vue', 'svelte', 'angular']) {
        const kept = new Set(Object.values(filesOf(result, target)).join('\n').match(/\w+Now\b/g));
        // the loop calls the parent, and the next time round a Svelte component may have another function from it
        assert.deepEqual([...kept], name === 'a loop left at once' && target === 'svelte' ? ['onLogNow'] : [], `${name}, ${target}`);
      }
    }
  });

  it('a function handed to a timer is called there only when it needs a value', async () => {
    const plain = filesOf(await converted(PLAIN['a function a timer is given, that reads nothing']!), 'vue')['T.vue']!;
    assert.match(plain, /setTimeout\(later, 100\)/);
    const late = filesOf(await converted(LATE['in a function a timer is given']!), 'vue')['T.vue']!;
    assert.match(late, /setTimeout\(\(\) => tell\(onLogNow, aNow, labelNow\), 100\)/);
  });

  for (const [name, code] of Object.entries(RESTARTED)) {
    it(`started anew: ${name}`, { skip: NO_PAGE }, async () => {
      const result = await converted(code);
      for (const x of result.targets) {
        assert.deepEqual([x.target, x.validated, x.diagnostics.filter((d) => d.code === 'late-read')], [x.target, true, []]);
        assert.doesNotMatch(Object.values(filesOf(result, x.target)).join('\n'), /Now\b/, x.target);
      }
      const vue = filesOf(result, 'vue');
      assert.deepEqual(await inVue(vue), await inReact(code), vue['T.vue']);
    });
  }

  for (const [name, code] of Object.entries(TAKEN_BACK)) {
    it(`taken back: ${name}`, { skip: NO_PAGE }, async () => {
      const result = await converted(code);
      for (const x of result.targets) assert.deepEqual([x.target, x.diagnostics.filter((d) => d.severity !== 'info')], [x.target, []]);
      const vue = filesOf(result, 'vue');
      assert.deepEqual(await inVue(vue), await inReact(code), vue['T.vue']);
    });
  }

  it('a listener that is left on is not taken for one that is taken back', async () => {
    for (const [name, code] of Object.entries(LEFT_ON)) {
      for (const x of (await converted(code)).targets) assert.match(x.diagnostics.filter((d) => d.code === 'late-read').map((d) => d.message).join('\n'), /^close may run after (a|a or onLog|onLog or a) was set, and reads (it|them)\./, `${name}, ${x.target}`);
    }
  });

  it('a timer that may run late after all is not taken for one that is started anew', async () => {
    for (const [name, code] of Object.entries(LEFT_TO_RUN)) {
      for (const x of (await converted(code)).targets) assert.match(x.diagnostics.filter((d) => d.code === 'late-read').map((d) => d.message).join('\n'), /^tell may run after (a|a or onLog|onLog or a) was set, and reads (it|them)\./, `${name}, ${x.target}`);
    }
  });

  it('an effect that depends on a function made anew runs for what that function reads, and says how that is different', async () => {
    const code = press('setA(a + 1);', '  const say = () => onLog(b);\n  const tell = () => { say(); onLog([a, label]); };\n  useEffect(() => { tell(); }, [tell]);\n');
    const result = await converted(code);
    assert.match(filesOf(result, 'vue')['T.vue']!, /watch\(\s*\[\(\) => onLog, \(\) => b\.value, \(\) => a\.value, \(\) => label\]/);
    assert.match(filesOf(result, 'svelte')['T.svelte']!, /\$effect\(\(\) => \{\s+onLogGiven;\s+b;\s+a;\s+labelGiven;/);
    for (const x of result.targets) {
      assert.equal(x.validated, true, x.target);
      assert.deepEqual(x.diagnostics.filter((d) => d.code === 'effect-function-dep').map((d) => [d.severity, d.line, d.message]), [['warning', 8, 'An effect of T depends on tell, which React makes anew on every render, so there it runs after every render; here it runs when onLog, b, a, label change. With useCallback around tell the two are the same.']], x.target);
    }
    const kept = await converted(code.replace('const tell = () => { say(); onLog([a, label]); };', 'const tell = useCallback(() => { say(); onLog([a, label]); }, [a]);'));
    assert.ok(kept.targets.every((x) => !x.diagnostics.some((d) => d.code === 'effect-function-dep')));
  });

  it('keeps the value in Svelte and Angular too', async () => {
    const result = await converted(LATE['after setting it']!);
    assert.match(filesOf(result, 'svelte')['T.svelte']!, /const aNow = a;\s+a = aNow \+ 1;\s+onLog\(aNow\);/);
    assert.match(filesOf(result, 'angular')['t.ts']!, /const aNow = this\.a\(\);\s+this\.a\.set\(aNow \+ 1\);\s+this\.log\.emit\(aNow\);/);
  });

  it('a Svelte parent changes the props while its callback runs', async () => {
    const code = press('onLog(value + 1); onLog(value);');
    const result = await converted(code);
    assert.match(filesOf(result, 'svelte')['T.svelte']!, /const valueNow = value;/);
    assert.doesNotMatch(filesOf(result, 'vue')['T.vue']!, /Now\b/);
  });

  it('a Svelte parent gives other callbacks while one of them runs', async () => {
    const code = `import { useState } from 'react';
type Props = { onDone?: () => void; onOpenChange?: (open: boolean) => void };
export default function T({ onDone, onOpenChange }: Props) {
  return <><button onClick={() => { onDone?.(); onOpenChange?.(false); }}>done</button><button onClick={() => onOpenChange?.(true)}>open</button></>;
}
`;
    const result = await converted(code);
    const svelte = filesOf(result, 'svelte')['T.svelte']!;
    assert.match(svelte, /const onOpenChangeNow = onOpenChange;\s+onDone\?\.\(\);\s+onOpenChangeNow\?\.\(false\);/);
    assert.match(svelte, /onclick=\{\(\) => onOpenChange\?\.\(true\)\}/);
    assert.doesNotMatch(filesOf(result, 'vue')['T.vue']!, /Now\b/);
  });

  it('a read through a ref is meant to give the newest value', async () => {
    const code = `${HEAD}export default function T({ onLog }: Props) {
  const now = useRef(onLog);
  now.current = onLog;
  return <button onClick={() => setTimeout(() => now.current('late'), 100)}>go</button>;
}
`;
    for (const target of ['vue', 'svelte']) assert.doesNotMatch(Object.values(filesOf(await converted(code), target)).join('\n'), /Now\b/, target);
  });

  it('says so when a function an event also calls cannot be given the value', async () => {
    const code = press('setA(a + 1); tell();', '  const tell = () => onLog(a);\n').replace('<p>', '<p onMouseLeave={tell}>');
    const [vue] = (await converted(code)).targets;
    const late = vue!.diagnostics.filter((d) => d.code === 'late-read');
    assert.deepEqual(late.map((d) => [d.severity, d.file, d.line]), [['warning', 'T.tsx', 6]]);
    assert.match(late[0]!.message, /^tell may run after a was set, and reads it\./);
    assert.equal(vue!.status, 'partial');
  });

  it('and names every value of one function in one line', async () => {
    const code = press('setA(a + 1); setB(b + 1); tell();', '  const tell = () => onLog(a + b);\n').replace('<p>', '<p onMouseLeave={tell}>');
    for (const x of (await converted(code)).targets) {
      assert.deepEqual(x.diagnostics.filter((d) => d.code === 'late-read').map((d) => d.message), ['tell may run after a or b was set, and reads them. React gives it the values of its render; here it gets the new ones. Give tell the values as arguments.'], x.target);
    }
  });

  it('playing them tells a late read from a kept one', { skip: NO_PAGE }, async () => {
    const code = LATE['after setting it']!;
    const { 'T.vue': vue, ...rest } = filesOf(await converted(code), 'vue');
    const late = vue!.replace(/\n\s+const aNow = a\.value;/, '').replaceAll('aNow', 'a.value');
    assert.notEqual(late, vue);
    assert.notDeepEqual(await inVue({ ...rest, 'T.vue': late }), await inReact(code));
  });
});
