/**
 * Markup held in script values that has an exact template form:
 * - a value assigned once per path of a `switch` or an `if … else if` chain (`let face; switch (design) { … }`) is the
 *   choice between those values, written where the template renders it;
 * - an array of elements at module level (`const HAIR = [null, <path/>]`) picked by position (`HAIR[i % HAIR.length]`)
 *   is one branch per element;
 * - a context provider under a condition (`{spin ? art : <Ctx.Provider value={still}>{art}</Ctx.Provider>}`) provides
 *   its value while the condition holds and the value from above otherwise.
 * Each converts cleanly (compiled and type-checked) on Vue and Svelte; Angular reports the conditional provider.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult, WebTarget } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

async function compileAll(files: Record<string, string>, targets: WebTarget[] = ['vue', 'svelte']): Promise<Map<WebTarget, TargetResult>> {
  const proj = tempProject(files);
  try {
    const r = await compile(proj.file('Entry.tsx'), { targets });
    return new Map(r.targets.map((x) => [x.target as WebTarget, x]));
  } finally {
    proj.remove();
  }
}

function text(r: TargetResult | undefined, file: string): string {
  const f = r?.files.find((x) => x.path.endsWith(file));
  assert.ok(f, `${file} emitted: ${r?.files.map((x) => x.path).join(', ')}`);
  return f.contents;
}

function clean(r: TargetResult | undefined): void {
  assert.ok(r, 'compiled');
  const loud = r.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
  assert.deepEqual(loud, [], `${r.target} ${r.status}`);
  assertAllCompile(r.target, r.files);
}

const squash = (s: string): string => s.replace(/\s+/g, ' ');

const SWITCH = `
import type { ReactNode } from 'react';
function Slot({ accent }: { accent: string }) { return <i className="slot" style={{ color: accent }} />; }
function Mesh({ accent }: { accent: string }) { return <b className="mesh" style={{ color: accent }} />; }
function Vent() { return <u className="vent" />; }
export default function Face({ design, accent }: { design: 'slot' | 'mesh' | 'grid' | 'vent'; accent: string }) {
  let face: ReactNode;
  switch (design) {
    case 'slot':
      face = <Slot accent={accent} />;
      break;
    case 'mesh':
    case 'grid':
      face = <Mesh accent={accent} />;
      break;
    default:
      face = <Vent />;
  }
  return <div className="face">{face}</div>;
}
`;

test('a value assigned per case of a switch is the choice between the cases (Vue, Svelte)', async () => {
  const out = await compileAll({ 'Entry.tsx': SWITCH });
  const vue = out.get('vue');
  const svelte = out.get('svelte');
  clean(vue);
  clean(svelte);
  const v = squash(text(vue, 'Face.vue'));
  assert.match(v, /v-if="design === 'slot'"/);
  assert.match(v, /v-else-if="design === 'mesh' \|\| design === 'grid'"/);
  assert.match(v, /<u v-else class="vent"><\/u>/);
  const s = squash(text(svelte, 'Face.svelte'));
  assert.match(s, /\{#if design === 'slot'\}/);
  assert.match(s, /\{:else if design === 'mesh' \|\| design === 'grid'\}/);
  assert.match(s, /\{:else\}/);
  assert.doesNotMatch(s, /let face/);
});

const IF_CHAIN = `
export default function Badge({ level }: { level: number }) {
  let mark = <span className="none">-</span>;
  if (level > 2) mark = <strong className="high">!</strong>;
  else if (level > 0) mark = <em className="low">.</em>;
  return <p>{mark}</p>;
}
`;

test('an if chain of assignments keeps the declared value where no branch assigns', async () => {
  const out = await compileAll({ 'Entry.tsx': IF_CHAIN });
  for (const target of ['vue', 'svelte'] as const) clean(out.get(target));
  const s = squash(text(out.get('svelte'), 'Badge.svelte'));
  assert.match(s, /\{#if level > 2\}<strong class="high">!<\/strong ?>\{:else if level > 0\}<em class="low">\.<\/em ?>\{:else\}<span class="none">-<\/span ?>\{\/if\}/);
});

const FALLTHROUGH = `
export default function Odd({ k }: { k: string }) {
  let face = <i />;
  switch (k) {
    case 'a':
      face = <b />;
    case 'b':
      face = <u />;
      break;
  }
  return <p>{face}</p>;
}
`;

test('a case that falls into the next one keeps its diagnostic', async () => {
  const out = await compileAll({ 'Entry.tsx': FALLTHROUGH });
  for (const target of ['vue', 'svelte'] as const) {
    const r = out.get(target);
    assert.ok(r?.diagnostics.some((d) => d.code === 'jsx-in-script' && d.severity === 'error'), `${target}: ${r?.diagnostics.map((d) => d.code).join(', ')}`);
  }
});

const HAIR = `
const HAIR = [
  null,
  <path key="tuft" d="M1 1h2" />,
  <circle key="bun" cx="12" cy="3" r="2" />,
];
export default function Faces({ count }: { count: number }) {
  return (
    <div>
      {Array.from({ length: count }, (_, index) => (
        <svg key={index} viewBox="0 0 24 24">
          {HAIR[index % HAIR.length]}
        </svg>
      ))}
    </div>
  );
}
`;

test('an array of elements picked by position is one branch per element, its length a number', async () => {
  const out = await compileAll({ 'Entry.tsx': HAIR });
  for (const target of ['vue', 'svelte'] as const) clean(out.get(target));
  const v = squash(text(out.get('vue'), 'Faces.vue'));
  assert.match(v, /v-if="index % 3 === 1"/);
  assert.match(v, /v-else-if="index % 3 === 2"/);
  assert.doesNotMatch(v, /HAIR/);
  const s = squash(text(out.get('svelte'), 'Faces.svelte'));
  assert.match(s, /\{#if index % 3 === 1\}<path d="M1 1h2"/);
  assert.doesNotMatch(s, /HAIR/);
});

const PROVIDER = `
import { createContext, useContext, type ReactNode } from 'react';
export const Fan = createContext<{ speed: number }>({ speed: 1 });
const STILL = { speed: 0 };
function Blade() {
  const { speed } = useContext(Fan);
  return <i className="blade" data-speed={speed} />;
}
export default function Case({ spin }: { spin: boolean }) {
  const art = <Blade />;
  return <div className="case">{spin ? art : <Fan.Provider value={STILL}>{art}</Fan.Provider>}</div>;
}
`;

test('a provider under a condition provides its value while the condition holds, the one from above otherwise', async () => {
  const out = await compileAll({ 'Entry.tsx': PROVIDER }, ['vue', 'svelte', 'angular']);
  for (const target of ['vue', 'svelte'] as const) clean(out.get(target));
  const v = squash(text(out.get('vue'), 'Case.vue'));
  assert.match(v, /const fanAbove = inject\(Fan, shallowRef\(/);
  assert.match(v, /provide\(\s?Fan,\s?computed\(\(\) => \(!spin \? STILL : fanAbove\.value\)\)/);
  const s = squash(text(out.get('svelte'), 'Case.svelte'));
  assert.match(s, /const fanAbove = Fan\.get\(\);/);
  assert.match(s, /Fan\.set\(\(\) => \(!spin \? STILL : fanAbove\(\)\)\)/);
  const ng = out.get('angular');
  assert.ok(!ng?.diagnostics.some((d) => d.code === 'context-provider'), 'Angular converts it too');
  const a = squash(text(ng, 'entry.ts'));
  assert.match(a, /private readonly fanAbove = inject\(Fan, \{ skipSelf: true,? \}\);/);
  assert.match(a, /public readonly fanValue = computed\(\(\) => \(!this\.spin\(\) \? STILL : this\.fanAbove\(\)\)\);/);
});

const CASE_VALUES = `
export default function Part({ kind, size }: { kind: 'fan' | 'pro' | 'mesh'; size: number }) {
  switch (kind) {
    case 'fan':
      return <i className="fan" style={{ width: size }} />;
    case 'pro': {
      const inner = Math.round(size * 0.84);
      return <b className="pro" style={{ width: inner, height: inner }} />;
    }
    default:
      return <u className="mesh" />;
  }
}
`;

test('a case of a returning switch may declare values before its markup', async () => {
  const out = await compileAll({ 'Entry.tsx': CASE_VALUES });
  for (const target of ['vue', 'svelte'] as const) clean(out.get(target));
  const s = squash(text(out.get('svelte'), 'Part.svelte'));
  assert.match(s, /Math\.round\(size \* 0\.84\)/);
  assert.match(s, /\{:else if kind === 'pro'\}<b class="pro"/);
});

const PASSED_WHOLE = `
const MARKS = [<i key="a" />, <b key="b" />];
function pick(list: unknown[], n: number) { return list[n % list.length]; }
export default function Marks({ n }: { n: number }) {
  return <p>{String(pick(MARKS, n) !== undefined)}</p>;
}
`;

test('an array of elements passed whole is a value, and stays reported', async () => {
  const out = await compileAll({ 'Entry.tsx': PASSED_WHOLE });
  for (const target of ['vue', 'svelte'] as const) {
    const r = out.get(target);
    assert.ok(r?.diagnostics.some((d) => d.code === 'module-jsx' && d.severity === 'error' && /MARKS/.test(d.message)), `${target}: ${r?.diagnostics.map((d) => d.code).join(', ')}`);
  }
});

const CREATE_ELEMENT = `
import { createElement } from 'react';
import { Inner } from './Inner';
export default function Wrap({ label }: { label: string }) {
  return createElement('div', { className: 'wrap' }, createElement(Inner, { label }), 'tail');
}
`;
const INNER = `
export function Inner({ label }: { label: string }) {
  return <span>{label}</span>;
}
`;

test('a component returning createElement(Tag, props, ...children) is that element', async () => {
  const out = await compileAll({ 'Entry.tsx': CREATE_ELEMENT, 'Inner.tsx': INNER });
  for (const target of ['vue', 'svelte'] as const) clean(out.get(target));
  assert.match(squash(text(out.get('vue'), 'Wrap.vue')), /<div class="wrap">\s?<Inner :label="label" \/>\s?tail\s?<\/div>/);
  assert.match(squash(text(out.get('svelte'), 'Wrap.svelte')), /<div class="wrap"\s?><Inner \{label\} \/>tail<\/div\s?>/);
});

const AS_CONST = `
export default function Sides({ on }: { on: boolean }) {
  return <div>{on && (['left', 'right'] as const).map((side) => <i key={side} data-side={side} />)}</div>;
}
`;

test('an iterable kept as const keeps its literal types in a Svelte each block', async () => {
  const out = await compileAll({ 'Entry.tsx': AS_CONST });
  for (const target of ['vue', 'svelte'] as const) clean(out.get(target));
  assert.match(text(out.get('svelte'), 'Sides.svelte'), /\{#each \(\['left', 'right'\] as const\) as side \(side\)\}/);
});
