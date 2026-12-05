/**
 * Output that type-checks as React's code did: React's event fields (never null in its types), callback refs typed for
 * their element, a setter handed on as a value, an aliased condition, a prop not passed to a component written in
 * place, and a type a sibling component file reads from the main file.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const SOURCE = `
import { useRef, useState, type DragEvent } from 'react';
type Shape = { w: number; h: number; src: string };
function Row({ label, dark }: { label: string; dark?: boolean }) {
  return <li data-dark={dark || undefined}>{label}</li>;
}
export function Picker({ value, onValueChange }: { value: string; onValueChange: (v: string) => void }) {
  return <button type="button" onClick={() => onValueChange(value + '!')}>{value}</button>;
}
export function Panel({ shape }: { shape: Shape }) {
  const keep = useRef<Shape | null>(null);
  keep.current = shape;
  return <p>{shape.w}</p>;
}
export default function Drop({ src }: { src: string }) {
  const [image, setImage] = useState<Shape | null>(null);
  const [label, setLabel] = useState('a');
  const items = useRef<(HTMLLIElement | null)[]>([]);
  const ready = image?.src === src;
  const take = (img: HTMLImageElement | null) => {
    if (img) setImage({ w: img.naturalWidth, h: img.naturalHeight, src });
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setLabel(e.dataTransfer.files.length ? 'file' : 'none');
  };
  return (
    <div className="drop" onDrop={onDrop} style={{ aspectRatio: ready ? image.w / image.h : 1 }}>
      <img ref={take} src={src} alt="" />
      <ul>{['x', 'y'].map((x, i) => <li key={x} ref={(el) => { items.current[i] = el; }}>{x}</li>)}</ul>
      <ul><Row label="one" /></ul>
      <Picker value={label} onValueChange={setLabel} />
      {image && <Panel shape={image} />}
    </div>
  );
}
`;

test('React-typed code stays type-clean on Vue and Svelte', async () => {
  const proj = tempProject({ 'Entry.tsx': SOURCE });
  try {
    const r = await compile(proj.file('Entry.tsx'), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) {
      const errors = tr.diagnostics.filter((d) => d.code === 'type-error').map((d) => d.message);
      assert.deepEqual(errors, [], tr.target);
      assertAllCompile(tr.target, tr.files);
      const text = tr.files.map((f) => f.contents).join('\n');
      // React's DragEvent.dataTransfer is never null
      assert.match(text, /e\.dataTransfer!\.files/, tr.target);
      // a prop not passed to a component written in place settles (`dark || undefined` is `undefined`)
      assert.doesNotMatch(text, /undefined \|\| undefined/, tr.target);
      if (tr.target === 'vue') {
        assert.match(text, /:ref="\(el\) => take\(el as HTMLImageElement \| null\)"/);
        assert.match(text, /items\[i\] = el as HTMLLIElement \| null;/);
        assert.match(text, /const setLabel = \(value: typeof label\.value \| \(\(previous: typeof label\.value\) => typeof label\.value\)\) =>/);
        assert.match(text, /:onValueChange="setLabel"/);
        assert.match(text, /ready \? image!\.w \/ image!\.h : 1/);
      }
    }
  } finally {
    proj.remove();
  }
});
