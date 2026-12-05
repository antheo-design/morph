/**
 * Vue: a style value the emitter cannot see is a string goes through `toPx` (React's px rule); the helper keeps a
 * string's own type, so `objectFit: fit` with `fit: 'cover' | 'contain'` is still one of Vue's CSSProperties values
 * (it was widened to `string`: TS2345). A choice of a string or nothing needs no helper at all.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { tempProject } from '../helpers.js';

const SRC = `type Fit = 'cover' | 'contain';

export default function Strip({ urls, fit = 'cover', turn }: { urls: string[]; fit?: Fit; turn: number }) {
  return (
    <div>
      {urls.map((url, i) => {
        const f = i === 0 ? fit : 'contain';
        return <img key={url} src={url} alt="" style={{ objectFit: f, backfaceVisibility: turn > 0 ? 'hidden' : undefined, width: turn }} />;
      })}
    </div>
  );
}
`;

test('a style value passed through toPx keeps its CSS type in Vue', async () => {
  const p = tempProject({ 'Entry.tsx': SRC });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['vue'] });
    const tr = r.targets[0];
    assert.ok(tr?.validated);
    assert.deepEqual(tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
    const vue = tr.files.map((f) => f.contents).join('\n');
    assert.match(vue, /function toPx<T extends string \| undefined>\(value: T\): T;/);
    assert.match(vue, /backfaceVisibility: turn > 0 \? 'hidden' : undefined/);
  } finally {
    p.remove();
  }
});
