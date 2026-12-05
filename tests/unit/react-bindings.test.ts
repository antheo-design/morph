/**
 * Components a package gives, and markup that needs a security note: what a target must never report as clean.
 * - a `/react` subpath of any package is a React binding (`swiper/react`), even when the package itself is framework-free;
 * - a component tag bound to a package morph does not map (neither local nor motion, icons or next) is an error naming
 *   the package, on every web target;
 * - each `dangerouslySetInnerHTML` carries one security warning naming the element and its line.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { classifyImport } from '../../src/analyzer/deps.js';
import type { TargetResult, WebTarget } from '../../src/types.js';
import { tempProject } from '../helpers.js';

const WEB: WebTarget[] = ['vue', 'svelte', 'angular'];

async function compileAll(files: Record<string, string>, targets: WebTarget[] = WEB): Promise<TargetResult[]> {
  const proj = tempProject(files);
  try {
    const r = await compile(proj.file('Entry.tsx'), { targets, typecheck: false });
    return r.targets;
  } finally {
    proj.remove();
  }
}

test('classifyImport: a /react subpath is a React binding, whatever the package', () => {
  assert.equal(classifyImport('swiper/react'), 'react-lib');
  assert.equal(classifyImport('swiper'), 'agnostic');
  assert.equal(classifyImport('swiper/modules'), 'agnostic');
  assert.equal(classifyImport('@lottiefiles/player/react'), 'react-lib');
  assert.equal(classifyImport('some-chart/react-dom'), 'react-lib');
  // the ones morph maps stay mapped
  assert.equal(classifyImport('motion/react'), 'motion');
  assert.equal(classifyImport('react-dom'), 'react');
  // a segment that only starts with the letters is not React
  assert.equal(classifyImport('gsap/reactive'), 'agnostic');
});

const SWIPER = `
import { Swiper, SwiperSlide } from 'swiper/react';
export default function Deck({ items }: { items: string[] }) {
  return <Swiper className="deck">{items.map((i) => <SwiperSlide key={i}>{i}</SwiperSlide>)}</Swiper>;
}
`;

test('a component from swiper/react is never clean, on any web target', async () => {
  for (const r of await compileAll({ 'Entry.tsx': SWIPER })) {
    assert.notEqual(r.status, 'clean', r.target);
    assert.ok(r.diagnostics.some((d) => d.code === 'react-library' && d.severity === 'error' && /swiper/.test(d.message)), `${r.target}: ${r.diagnostics.map((d) => d.message).join(' | ')}`);
  }
});

test('a component tag from a package morph does not map is an error naming the package', async () => {
  // `chart-kit` is unknown and `swiper` framework-free: their functions may run anywhere, their components cannot
  const source = `
import { Chart, makeScale } from 'chart-kit';
import { Swiper } from 'swiper';
export default function Panel({ values }: { values: number[] }) {
  const scale = makeScale(values);
  return <section className="panel"><Chart data={values} scale={scale} /><Swiper /></section>;
}
`;
  for (const r of await compileAll({ 'Entry.tsx': source })) {
    assert.equal(r.status, 'unsupported', r.target);
    const errors = r.diagnostics.filter((d) => d.code === 'react-library' && d.severity === 'error');
    assert.ok(errors.some((d) => /<Chart>/.test(d.message) && /chart-kit/.test(d.message)), `${r.target}: ${errors.map((d) => d.message).join(' | ')}`);
    assert.ok(errors.some((d) => /<Swiper>/.test(d.message) && /'?swiper'?/.test(d.message)), `${r.target}: ${errors.map((d) => d.message).join(' | ')}`);
    assert.ok(errors.every((d) => d.line === 2 || d.line === 3), `${r.target}: the import's line`);
  }
});

test('a package function (not a component) used in script code stays as it is', async () => {
  const source = `
import { nanoid } from 'nanoid';
export default function Tag() {
  const id = nanoid();
  return <span id={id} className="tag">tag</span>;
}
`;
  for (const r of await compileAll({ 'Entry.tsx': source })) {
    assert.ok(!r.diagnostics.some((d) => d.code === 'react-library'), `${r.target}: ${r.diagnostics.map((d) => d.message).join(' | ')}`);
  }
});

test('dangerouslySetInnerHTML: one security warning per use, naming the element and the line', async () => {
  const source = `
export default function Rich({ a, b }: { a: string; b: string }) {
  return (
    <div className="rich">
      <p dangerouslySetInnerHTML={{ __html: a }} />
      <section dangerouslySetInnerHTML={{ __html: b }} />
    </div>
  );
}
`;
  for (const r of await compileAll({ 'Entry.tsx': source }, ['vue', 'svelte'])) {
    const warnings = r.diagnostics.filter((d) => d.code === 'inner-html');
    assert.equal(warnings.length, 2, `${r.target}: ${warnings.map((d) => d.message).join(' | ')}`);
    const p = warnings.find((d) => d.line === 5);
    const section = warnings.find((d) => d.line === 6);
    assert.ok(p && /<p>/.test(p.message) && /XSS/.test(p.message) && /sanitiz/.test(p.message), r.target);
    assert.ok(section && /<section>/.test(section.message), r.target);
    assert.ok(warnings.every((d) => d.severity === 'warning'), r.target);
  }
});
