/**
 * A component's own props object spread onto a child component on Angular (`<View {...DEFAULTS} {...props} />`): each key
 * of the props type, inherited ones included, is bound on its own from the component's input, with the child's
 * destructuring default where it reads the prop off its props object; where a key cannot be passed exactly the spread is
 * a located `angular-spread` error. A spread is never dropped without a word (it was, for a child whose props come only
 * from a type of another file: sliders/sliders/glow.tsx rendered with no props).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

async function angular(files: Record<string, string>, entry = 'Entry.tsx'): Promise<TargetResult> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    return ng;
  } finally {
    p.remove();
  }
}

const main = (ng: TargetResult): string => ng.files.find((f) => /entry\.ts$/.test(f.path))?.contents ?? '';

const TYPES = `
export interface SliderProps {
  label?: string;
  unit?: string;
  size?: 'sm' | 'md';
  value?: number;
}
`;

test('Angular: the props object spread onto a child whose props come from another file is bound key by key', async () => {
  const ng = await angular({
    'types.ts': TYPES,
    'Entry.tsx': `
import type { SliderProps } from './types';
const DEFAULTS: Partial<SliderProps> = {};
function describe(p: SliderProps): string {
  return [p.label ?? 'slider', p.value ?? 0].join(' ');
}
function SliderView(props: SliderProps) {
  const { unit = '', size = 'md' } = props;
  return <p data-size={size} aria-label={props.label ?? 'slider'}>{describe(props)}{unit}</p>;
}
export function Slider(props: SliderProps) {
  return <SliderView {...DEFAULTS} {...props} />;
}
`,
  });
  assert.deepEqual(ng.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`), []);
  const code = main(ng);
  // (M5: SliderView is its root element, `p[uiSliderView]`)
  const view = /<p uiSliderView([\s\S]*?)><\/p>/.exec(code)?.[1] ?? '';
  assert.match(view, /\[label\]="label\(\)"/);
  assert.match(view, /\[unit\]="unit\(\) \?\? ''"/);
  assert.match(view, /\[size\]="size\(\) \?\? 'md'"/);
  assert.match(view, /\[value\]="value\(\)"/);
  const { problems } = await compileAngular(ng.files);
  assert.deepEqual(problems.map((p) => `${p.path}: ${p.message}`), []);
});

const SITE = (site: string): string => `
import type { SliderProps } from './types';
const BASE: SliderProps = { label: 'Base' };
function SliderView(props: SliderProps) {
  return <p aria-label={props.label ?? 'slider'}>{JSON.stringify(props)}</p>;
}
export function Slider(props: SliderProps) {
  return ${site};
}
`;

test('Angular: a props spread that another spread overlaps is a located angular-spread error', async () => {
  const ng = await angular({ 'types.ts': TYPES, 'Entry.tsx': SITE('<SliderView {...BASE} {...props} />') });
  const error = ng.diagnostics.find((d) => d.code === 'angular-spread' && d.severity === 'error');
  assert.ok(error, ng.diagnostics.map((d) => d.message).join('; '));
  assert.match(error.message, /another spread on the element also passes label/);
  assert.equal(ng.status, 'unsupported');
});

test('Angular: an attribute written before a props spread that passes the same key keeps it, with a warning', async () => {
  const ng = await angular({ 'types.ts': TYPES, 'Entry.tsx': SITE('<SliderView label="Fixed" {...props} />') });
  const warning = ng.diagnostics.find((d) => d.code === 'angular-spread');
  assert.ok(warning, ng.diagnostics.map((d) => d.message).join('; '));
  assert.equal(warning.severity, 'warning');
  assert.match(warning.message, /gets label from an attribute written before the spread/);
  // (M5: SliderView is its root element, `p[uiSliderView]`, and every value a caller gives it is bound)
  const view = /<p uiSliderView([\s\S]*?)><\/p>/.exec(ng.files.find((f) => /entry\.ts$/.test(f.path))?.contents ?? '')?.[1] ?? '';
  assert.match(view, /\[label\]="'Fixed'"/);
  assert.match(view, /\[unit\]="unit\(\)"/);
  assert.equal(ng.status, 'partial');
});
