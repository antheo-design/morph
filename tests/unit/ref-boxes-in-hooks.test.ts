/**
 * Refs handed to a hook, as the site's effect menus hand theirs (`useMenuEffect({ panelRef, … })`, which keeps
 * `latest = useRef({ cfg, … })` and writes it after each render):
 *
 * - Vue: an element ref held in an object given to a hook was the Vue Ref itself, whose `.current` the hook's code read
 *   as undefined (TS2741, and the effect never found its panel). It is a live `{ current }` box over the Ref, as an
 *   element ref given to a function already was.
 * - Angular: a hook's ref whose first value reads the hook's parameters and that the hook writes later was made while
 *   the component was built, before Angular sets the inputs it reads (NG0950 at run time for a required input). It is a
 *   box made at once whose first value is made at its first read (`lazyBox`), and the write replaces it.
 *
 * Through the real Vue compiler and Angular's strict templates.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const ENTRY = `import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

interface Args {
  size: number;
  boxRef: RefObject<HTMLDivElement | null>;
}

/** Keeps the latest size in a ref it writes after each render, and measures the box it is handed in an object. */
function useMeasure({ size, boxRef }: Args): number {
  const latest = useRef({ size, at: 0 });
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    latest.current = { size, at: latest.current.at + 1 };
  });
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (el) setWidth(el.offsetWidth + latest.current.size);
  }, [boxRef]);
  return width;
}

export default function Entry({ size = 2 }: { size?: number }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const width = useMeasure({ size, boxRef });
  return (
    <div ref={boxRef} style={{ width: 100 }} data-width={width}>
      {width}
    </div>
  );
}
`;

const loud = (tr: TargetResult): string => tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`).join('\n');
const file = (tr: TargetResult | undefined, re: RegExp): string => tr?.files.find((f) => re.test(f.path))?.contents ?? '';

test('an element ref held in an object given to a hook is a live box on Vue; a hook ref made from its parameters and written later is made at its first read on Angular', async () => {
  const p = tempProject({ 'Entry.tsx': ENTRY });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['vue', 'angular'] });
    for (const tr of r.targets) {
      assert.equal(tr.status, 'clean', `${tr.target}: ${loud(tr)}`);
      assert.ok(tr.validated, tr.target);
      assertAllCompile(tr.target, tr.files);
    }
    assert.match(file(r.targets.find((x) => x.target === 'vue'), /Entry\.vue$/), /boxRef: \{\s*get current\(\) \{\s*return boxRef\.value;\s*\},\s*set current\(element\) \{\s*boxRef\.value = element;/);
    const ng = file(r.targets.find((x) => x.target === 'angular'), /entry\.ts$/);
    assert.match(ng, /const latest: \{\s*current: \{\s*size: number;\s*at: number;\s*\};\s*\} = lazyBox<\{\s*size: number;\s*at: number;\s*\}>\(\(\) =>\s*untracked\(\(\) => \(\{\s*size: options\.size,/);
    assert.match(ng, /latest\.current = \{/);
    assert.doesNotMatch(ng, /let latest = \{/);
  } finally {
    p.remove();
  }
});
