/**
 * Svelte, DOM events as React delivers them: React's onFocus and onBlur bubble (React listens to focusin and focusout),
 * so a focus inside an element reaches the element's handler; the DOM's focus and blur do not bubble, so the output
 * binds focusin and focusout. React's wheel listener is passive: a handler that may call preventDefault() is said to
 * differ (Svelte's onwheel is not passive); one that never does is the same. Each file passes the real Svelte compiler
 * and the strict type check.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { tempProject } from '../helpers.js';

const svelteOf = async (files: Record<string, string>, entry: string) => {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['svelte'] });
    const tr = r.targets[0];
    assert.ok(tr);
    return tr;
  } finally {
    p.remove();
  }
};

test('onFocus and onBlur bind focusin and focusout, which bubble as React delivers them', async () => {
  const code = `import { useState } from 'react';

export function Group({ onLeave }: { onLeave?: () => void }) {
  const [inside, setInside] = useState(false);
  return (
    <fieldset
      data-inside={inside ? '' : undefined}
      onFocus={() => setInside(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setInside(false);
          onLeave?.();
        }
      }}
    >
      <input aria-label="Name" />
      <input aria-label="Mail" onFocusCapture={() => setInside(true)} />
    </fieldset>
  );
}
`;
  const tr = await svelteOf({ 'Group.tsx': code }, 'Group.tsx');
  assert.equal(tr.status, 'clean', tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  assert.ok(tr.validated);
  const out = tr.files.find((f) => f.path.endsWith('Group.svelte'))?.contents ?? '';
  assert.match(out, /onfocusin=\{\(\) => inside = true\}/);
  assert.match(out, /onfocusout=\{e => \{/);
  assert.match(out, /onfocusincapture=\{/);
  assert.doesNotMatch(out, /onfocus=|onblur=/);
});

test('a wheel handler that may call preventDefault differs (React listens passively); one that never does is the same', async () => {
  const code = `import { useState } from 'react';

export function Knob() {
  const [v, setV] = useState(0);
  const turn = (e: React.WheelEvent<HTMLDivElement>) => setV(v + (e.deltaY < 0 ? 1 : -1));
  return (
    <div>
      <div className="a" onWheel={turn}>{v}</div>
      <div className="b" onWheel={(e) => { e.preventDefault(); setV(0); }}>reset</div>
    </div>
  );
}
`;
  const tr = await svelteOf({ 'Knob.tsx': code }, 'Knob.tsx');
  const wheel = tr.diagnostics.filter((d) => d.code === 'wheel-passive');
  assert.equal(wheel.length, 1, tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  assert.equal(wheel[0]?.severity, 'warning');
  assert.equal(tr.status, 'partial');
  const plain = await svelteOf({ 'Knob.tsx': code.replace("<div className=\"b\" onWheel={(e) => { e.preventDefault(); setV(0); }}>reset</div>", '') }, 'Knob.tsx');
  assert.equal(plain.status, 'clean', plain.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
});
