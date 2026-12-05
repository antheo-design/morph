/**
 * What a reviewer of the Vue and Svelte output asked for, each on the smallest React source: an updater with a body
 * written as statements, a listener that only calls written inline, a rest that holds attributes alone, a ref that only
 * mirrors a prop for callbacks, rows that carry what their markup reads, an exit stated once (with the element's other
 * Framer props, the `out:` transition taking nothing), and React's
 * hook lint directives left out.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const SOURCE = `
import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
export function Tags({ items, onPick }: { items: string[]; onPick?: (id: string) => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState(true);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const pick = useCallback((id: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    onPickRef.current?.(id);
  }, []);
  useEffect(() => {
    document.title = String(picked.size);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked]);
  return (
    <div>
      {items.map((id) => {
        const on = picked.has(id);
        const label = on ? id.toUpperCase() : id;
        const tone = label.length > 3 ? 'long' : 'short';
        return <button key={id} type="button" data-tone={tone} onClick={() => pick(id)}>{label}</button>;
      })}
      <AnimatePresence>
        {open && <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setOpen(false)}>hi</motion.p>}
      </AnimatePresence>
    </div>
  );
}
export function Plain({ label, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" {...props}>{label}</button>;
}
`;

test('the output says each thing once, the way the framework says it', async () => {
  const proj = tempProject({ 'Tags.tsx': SOURCE });
  try {
    const r = await compile(proj.file('Tags.tsx'), { targets: ['vue', 'svelte'], typecheck: false });
    for (const tr of r.targets) {
      assertAllCompile(tr.target, tr.files);
      const text = tr.files.map((f) => f.contents).join('\n');
      const read = tr.target === 'vue' ? 'picked.value' : 'picked';
      // the updater's statements in place, reading the state once
      assert.match(text, new RegExp(`const prev = ${read.replace('.', '\\.')};\\s*const next = new Set\\(prev\\);`), tr.target);
      assert.doesNotMatch(text, /\(\(prev(: Set<string>)?\) => \{/, tr.target);
      // the latest-value ref is gone: the callback reads the prop
      assert.doesNotMatch(text, /onPickRef/, tr.target);
      assert.match(text, /onPick\?\.\(id\)/, tr.target);
      assert.equal(tr.diagnostics.filter((d) => d.code === 'render-ref').length, 0, tr.target);
      // React's hook lint rules have nothing to silence here
      assert.doesNotMatch(text, /react-hooks/, tr.target);
      if (tr.target === 'vue') {
        assert.match(text, /@click="pick\(row\.id\)"/);
        // a row carries what its markup reads (`on` only feeds `label`)
        assert.match(text, /return \{\s*id,\s*label,\s*tone,\s*\};/);
        // every declared prop is named: the rest is the attributes
        assert.doesNotMatch(text, /propsDeclared/);
        assert.match(text, /v-bind="attrs"/);
      } else {
        // the action holds the exit with the element's other Framer props; the out: transition only keeps the element
        assert.match(text, /use:motionAction=\{\{\s*initial: \{\s*opacity: 0\s*\},\s*animate: \{\s*opacity: 1\s*\},\s*exit: \{\s*opacity: 0\s*\}/);
        assert.match(text, /out:motionExit[\s>]/);
        assert.doesNotMatch(text, /out:motionExit=/);
      }
    }
  } finally {
    proj.remove();
  }
});
