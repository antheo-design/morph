/**
 * Props that extend an SVG element's (`React.SVGProps<SVGSVGElement>`) are typed on Svelte with that element:
 * `SVGAttributes<SVGSVGElement>`, so the rest spread onto the <svg> type-checks (with `HTMLElement` the handlers'
 * `currentTarget` does not match the svg's, and the spread is a type error).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { tempProject } from '../helpers.js';

test('SVGProps<SVGSVGElement> is SVGAttributes<SVGSVGElement> on Svelte, and the spread onto <svg> checks', async () => {
  const p = tempProject({
    'components/Grid.tsx': "interface GridProps extends React.SVGProps<SVGSVGElement> {\n  size?: number;\n}\n\nexport function Grid({ size = 40, className, ...props }: GridProps) {\n  return <svg aria-hidden=\"true\" className={className} {...props}><rect width={size} height={size} /></svg>;\n}\n",
  });
  try {
    const r = await compile(p.file('components/Grid.tsx'), { targets: ['svelte'] });
    const tr = r.targets[0];
    assert.ok(tr);
    assert.equal(tr.status, 'clean', tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
    assert.match(tr.files.map((f) => f.contents).join('\n'), /type Props = SVGAttributes<SVGSVGElement> & \{/);
  } finally {
    p.remove();
  }
});
