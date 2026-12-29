import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { analyze, compile } from '../../../src/index.js';
import { compileAngular } from '../../../src/targets/angular/ngc.js';
import type { TargetResult } from '../../../src/types.js';
import { assertAllCompile } from '../../helpers.js';
import { KIT } from '../../native.js';
import { SITE_COMPONENTS, SITE_ROOT } from '../site-root.js';

const COMPONENTS = SITE_COMPONENTS;
const SHINY = join(COMPONENTS, 'buttons', 'shiny-button', 'ShinyButton.tsx');
const HOLD = join(COMPONENTS, 'interactions', 'hold-morph', 'HoldMorph.tsx');
const FOIL = join(COMPONENTS, 'effects', 'foil', 'foil-effect.tsx');

/**
 * React Native output is held to what a phone runs. Either it stands, or it is refused with the errors that say why:
 * these components use the browser itself, so which of the two it is depends on how much of that morph converts.
 */
function assertNativeHonest(result: TargetResult | undefined): void {
  assert.ok(result);
  const errors = result.diagnostics.filter((d) => d.severity === 'error');
  if (result.validated) assertAllCompile('react-native', result.files);
  else {
    assert.equal(result.status, 'unsupported');
    assert.ok(errors.some((d) => d.code.startsWith('rn-')), 'refused, and no error says why');
  }
}

/** Whether a name of the browser that is still in the output is an error of the result. */
const saysOf = (result: TargetResult | undefined, file: string, name: RegExp): boolean =>
  !name.test(result?.files.find((f) => f.path.endsWith(file))?.contents ?? '') || !!result?.diagnostics.some((d) => d.severity === 'error' && d.message.includes(file) && name.test(d.message));

test('ShinyButton: next/font and cn() across files; Vue and Svelte convert, partial only for the font', async () => {
  const a = await analyze(SHINY);
  assert.equal(a.components[0]?.name, 'ShinyButton');
  assert.ok(a.features.nextFont);
  assert.ok(a.graph.includes('src/components/buttons/shared/button-core.ts'));
  assert.ok(a.graph.includes('src/lib/utils.ts'));
  const r = await compile(SHINY);
  for (const t of r.targets.filter((x) => x.target !== 'react-native')) {
    assert.ok(t.validated, `${t.target} passes its compiler`);
    assertAllCompile(t.target, t.files);
    assert.equal(t.diagnostics.filter((d) => d.severity === 'error').length, 0, t.target);
  }
  const vue = r.targets.find((t) => t.target === 'vue');
  const svelte = r.targets.find((t) => t.target === 'svelte');
  // the only finding on the web targets is the font: next/font becomes a CSS font-family, honestly reported
  for (const t of [vue, svelte]) {
    assert.equal(t?.status, 'partial');
    assert.deepEqual([...new Set(t?.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.code))], ['next-font']);
  }
  const core = vue?.files.find((f) => f.path.endsWith('button-core.ts'))?.contents ?? '';
  assert.match(core, /className: "font-\['Source_Serif_4',serif\]"|className: 'font-\[\\'Source_Serif_4\\',serif\]'/);
  assert.doesNotMatch(core, /next\/font/);
  const rn = r.targets.find((t) => t.target === 'react-native');
  assertNativeHonest(rn);
  assert.ok(saysOf(rn, 'ShinyButton.tsx', /onAnimationEnd/), 'the glint is taken away by an event no phone has');
  assert.equal(rn?.status, KIT ? 'clean' : 'partial', 'without a React Native to check the types against, nothing is called clean');
  const said = (code: string, text: RegExp): boolean => !!rn?.diagnostics.some((d) => d.code === code && text.test(d.message));
  const star = rn?.files.find((f) => f.path.endsWith('ShinyButton.tsx'))?.contents ?? '';
  assert.match(star, /<MovingFiltered\s/, 'the star has a size of its own, so its glow is drawn on iOS too');
  assert.match(star, /filter: 'drop-shadow\(/, 'and the glow is in its style');
  assert.ok(said('native-hover', /left out/) && said('native-font', /Source Serif 4/), 'what hover did is left out, the font is loaded by the app, and it says so');
});

test('HoldMorph: converts what it can, reports what it cannot, never emits broken files', async () => {
  const a = await analyze(HOLD);
  assert.equal(a.components[0]?.name, 'HoldMorph');
  assert.ok(a.graph.some((f) => f.includes('morph-core/morph-core.tsx')));
  const r = await compile(HOLD);
  const native = r.targets.find((t) => t.target === 'react-native');
  assertNativeHonest(native);
  for (const name of [/document/, /window\.addEventListener/, /querySelector/]) assert.ok(saysOf(native, 'morph-core.tsx', name), String(name));
  for (const t of r.targets.filter((x) => x.target !== 'react-native')) {
    // a file Angular refuses is not run through its compiler by the pipeline (unsupported either way): compiled here
    if (t.target === 'angular' && t.status === 'unsupported') {
      assert.equal(t.validated, false);
      assert.deepEqual((await compileAngular(t.files, false, SITE_ROOT)).problems, [], 'angular output passes its compiler even where parts are unconverted');
    } else assert.ok(t.validated, `${t.target} output passes its compiler even where parts are unconverted`);
    assertAllCompile(t.target, t.files);
  }
  for (const target of ['vue', 'svelte'] as const) {
    const t = r.targets.find((x) => x.target === target);
    const errors = t?.diagnostics.filter((d) => d.severity === 'error') ?? [];
    // the trigger icon comes from a render helper of another file: Vue imports it as a render function, Svelte as an
    // exported snippet passed only while its predicate says it renders
    assert.equal(t?.status, 'partial', target);
    assert.deepEqual(errors, []);
    if (target === 'svelte') assert.match(t?.files.find((f) => f.path.endsWith('HoldMorph.svelte'))?.contents ?? '', /icon=\{showsTriggerIcon\(icon, danger \? 'trash' : 'check'\) \? iconSnippet : undefined\}/);
    const sfc = t?.files.find((f) => /HoldMorph\.(vue|svelte)$/.test(f.path))?.contents ?? '';
    assert.match(sfc, /holdTimer/);
    assert.match(sfc, /clearTimeout\(holdTimer\)/);
  }
});

test('FoilEffect: the canvas loop moves into a framework-free core; a phone runs the same shader off its screen', async () => {
  const a = await analyze(FOIL);
  assert.deepEqual(a.components.map((c) => c.name).sort(), ['FoilEffect', 'FoilImage', 'FoilText', 'MaterialSurface']);
  assert.ok(a.features.glsl);
  assert.ok(a.graph.includes('src/components/effects/foil/foil-shader.ts'));
  const r = await compile(FOIL);
  for (const target of ['vue', 'svelte'] as const) {
    const t = r.targets.find((x) => x.target === target);
    assert.ok(t?.validated, target);
    assertAllCompile(target, t?.files ?? []);
    assert.equal(t?.status, 'clean', `${target}: ${t?.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`).join('\n')}`);
    // FoilText's children are typed `string` and passed on as text (`text={children}`): on Svelte a string prop named
    // children, as React's type says, not a snippet
    if (target === 'svelte') assert.match(t?.files.find((f) => f.path.endsWith('FoilText.svelte'))?.contents ?? '', /children: string;[\s\S]*text=\{children\}/);
    // one file per component that needs one: no folder index, shared module or separate core file
    assert.ok(!t?.files.some((f) => /(\/index\.ts|\/shared(\.svelte)?\.ts|\.core\.ts)$/.test(f.path)), `${target}: ${t?.files.map((f) => f.path).join(', ')}`);
    const host = t?.files.find((f) => /function mountMaterialSurface\(/.test(f.contents));
    assert.ok(host, `${target} has the canvas loop`);
    // the loop is framework-free code in the module script, beside the component that runs it
    const moduleScript = host.contents.match(/<script (?:module )?lang="ts">([\s\S]*?)<\/script>/)?.[1] ?? '';
    assert.match(moduleScript, /function mountMaterialSurface\(\s*element: HTMLCanvasElement/);
    assert.match(moduleScript, /cancelAnimationFrame\(raf\)/);
    assert.match(moduleScript, /io\.disconnect\(\)/);
    assert.doesNotMatch(moduleScript, /from 'react'|useEffect|useRef/);
  }
  const rn = r.targets.find((x) => x.target === 'react-native');
  assertNativeHonest(rn);
  // without a React Native to check the types against, that is said, and it is all there is to say
  assert.deepEqual(rn?.diagnostics.filter((d) => d.severity === 'warning' || d.severity === 'error').map((d) => d.code), KIT ? [] : ['rn-not-type-checked']);
  // the shader is the author's own: a phone runs it in OpenGL, off the screen, and the canvas on the screen draws it
  const shader = rn?.files.find((f) => f.path.endsWith('foil-shader.ts'))?.contents ?? '';
  assert.match(shader, /float fxHash12\(vec2 p\)/);
  assert.match(rn?.files.find((f) => f.path.endsWith('material-engine.ts'))?.contents ?? '', /offScreenGL|canvas-offscreen/);
  const effect = rn?.files.find((f) => f.path.endsWith('foil-effect.tsx'))?.contents ?? '';
  assert.match(effect, /<Canvas2D/);
  assert.match(effect, /new NativeIntersectionObserver\(/);
  assert.doesNotMatch(effect, /\bdocument\.|\bwindow\.|<canvas|<div/);
});
