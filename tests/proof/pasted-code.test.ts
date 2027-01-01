import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { prove } from '../../src/proof/index.js';
import { readerOf } from '../../src/readers/index.js';

const READERS = { react: await readerOf('react'), vue: await readerOf('vue'), svelte: await readerOf('svelte'), angular: await readerOf('angular'), 'react-native': await readerOf('react-native') };

/*
 * Things that stand in components people paste, which Proof once took for a difference or could not follow. Each pair is
 * written by hand, and beside each stands one that looks alike and does something else: it must never be called the same.
 */
type Output = 'vue' | 'svelte' | 'angular' | 'react-native';
const NAMES: Record<Output, string> = { vue: 'Part.vue', svelte: 'Part.svelte', angular: 'part.ts', 'react-native': 'Part.tsx' };
const unit = (framework: 'react' | Output, file: string, code: string) => READERS[framework]!({ file, code, files: new Map([[file, code]]) });
const found = (react: string, output: Output, code: string): string[] =>
  prove([unit('react', 'Part.tsx', react)], [unit(output, NAMES[output], code)]).flatMap((r) => r.obligations.filter((o) => o.verdict !== 'proved').map((o) => `${o.verdict}: ${o.what}: ${o.reason ?? ''}`));
const isSame = (react: string, output: Output, code: string): void => assert.deepEqual(found(react, output, code), []);
const says = (react: string, output: Output, code: string, sentence: RegExp): void => {
  const all = found(react, output, code);
  assert.ok(all.some((f) => sentence.test(f)), `${sentence} is not among:\n${all.join('\n') || '(all proved)'}`);
};
/** The same file with one thing changed, which must be there to be changed. */
const changed = (code: string, from: string, to: string): string => {
  assert.ok(code.includes(from), `nothing to change: ${from}`);
  return code.replace(from, to);
};
const angular = (template: string, body: string, before = ''): string => `import { Component, input, output } from '@angular/core';
${before}
@Component({ selector: 'app-part', host: { style: 'display: contents' }, template: \`${template}\` })
export class Part { ${body} }`;

describe('a variable of the style that is a number', () => {
  const react = `export function Part({ speed = 1 }: { speed?: number }) { return <div style={{ '--speed': speed }}>x</div>; }`;
  const good = angular('<div [style.--speed]="speed()">x</div>', 'readonly speed = input(1);');

  it('is set by the same name in Angular', () => isSame(react, 'angular', good));
  it('is not another variable or another number', () => {
    says(react, 'angular', changed(good, 'style.--speed', 'style.--spin'), /^differs: `style` of <div>.*--sp/);
    says(react, 'angular', changed(good, '"speed()"', '"speed() * 2"'), /^differs: `style` of <div>/);
  });
});

describe('an input whose default also stands in for what a parent gives as undefined', () => {
  const react = `const NONE: readonly string[] = ['a'];
export function Part({ names = NONE }: { names?: readonly string[] }) { return <p>{names.length}</p>; }`;
  const good = angular('<p>{{ names().length }}</p>', 'readonly names = input<readonly string[], readonly string[] | undefined>(NONE, { transform: (value) => value ?? NONE });', "const NONE: readonly string[] = ['a'];");

  it('is the default of React', () => {
    isSame(react, 'angular', good);
    isSame(react, 'angular', changed(good, 'value ?? NONE', 'value === undefined ? NONE : value'));
  });

  it('is not read where the function does anything else, and nothing is said for sure about what it gives', () => {
    for (const other of ['value ?? []', 'NONE', '(value ?? NONE).slice(1)', 'value === undefined ? value : NONE']) {
      const all = found(react, 'angular', changed(good, 'value ?? NONE', other));
      assert.ok(all.some((f) => /^open: everything in the file was read/.test(f)), `${other}: ${all.join('\n')}`);
      assert.deepEqual(all.filter((f) => /^differs: the same text shows/.test(f)), []);
    }
  });

  it('keeps null apart where a parent may give it', () => {
    const type = 'readonly string[] | null';
    const [r, a] = [react.replace('names?: readonly string[]', `names?: ${type}`).replace('names.length', 'names?.length'), good.replace('names().length', 'names()?.length').replace('input<readonly string[], readonly string[] | undefined>', `input<${type}, ${type} | undefined>`)];
    says(r, 'angular', a, /^open: everything in the file was read/);
    isSame(r, 'angular', changed(a, 'value ?? NONE', 'value === undefined ? NONE : value'));
  });
});

describe('an animation of the page kept in a ref', () => {
  const react = `import { useRef } from 'react';
export function Part({ onDone }: { onDone?: () => void }) {
  const move = useRef<Animation | null>(null);
  return <button type="button" onClick={(event) => { move.current?.cancel(); move.current = event.currentTarget.animate([{ opacity: 0 }], { duration: 90 }); onDone?.(); }}>x</button>;
}`;
  const good = `<script lang="ts">
  let { onDone }: { onDone?: () => void } = $props();
  let move: Animation | null = null;
</script>
<button type="button" onclick={(event) => { move?.cancel(); move = event.currentTarget.animate([{ opacity: 0 }], { duration: 90 }); onDone?.(); }}>x</button>`;

  it('runs no code of the component when it starts or stops', () => isSame(react, 'svelte', good));
  it('is started with the same values and stopped first', () => {
    says(react, 'svelte', changed(good, 'duration: 90', 'duration: 900'), /^differs: `click` on <button>/);
    says(react, 'svelte', changed(good, 'move?.cancel(); ', ''), /^differs: `click` on <button>/);
  });
  it('is somebody else\'s code where the type is one of the file', () => {
    const own = "import type { Animation } from './moves';\n";
    says(own + react, 'svelte', good.replace('<script lang="ts">\n', `<script lang="ts">\n  ${own}`), /^(?:open|differs): `click` on <button>.*may change it/);
  });
});

describe('props that are taken by name and handed on whole', () => {
  const react = `import { Dial } from './dial';
export function Part(props: { size?: number; label?: string }) { const { size = 48 } = props; return <p title={String(size)}><Dial {...props} size={size} /></p>; }`;
  const good = `<script lang="ts">
  import { Dial } from './dial';
  let props: { size?: number; label?: string } = $props();
  const { size = 48 } = $derived(props);
</script>
<p title={String(size)}><Dial {...props} {size} /></p>`;

  it('are the same in Svelte', () => isSame(react, 'svelte', good));
  it('have the same defaults, and are all handed on', () => {
    says(react, 'svelte', changed(good, 'size = 48', 'size = 24'), /^differs: /);
    says(react, 'svelte', changed(good, '{...props} ', ''), /^(?:differs|open): .*(?:spread|other prop)/);
  });
});

describe('a style that ends with what a parent gives', () => {
  const react = `const TONES = { calm: { edge: 'red' }, loud: { edge: 'blue' } };
export function Part({ tone = 'calm', edge, style }: { tone?: 'calm' | 'loud'; edge?: string; style?: React.CSSProperties }) { return <div style={{ borderColor: edge ?? TONES[tone].edge, padding: 4, ...style }}>x</div>; }`;
  const helper = `const UNITLESS = new Set(
  'animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth WebkitLineClamp MozAnimationIterationCount msFlex msFlexGrow msFlexShrink msZoom WebkitFlex WebkitFlexGrow WebkitFlexShrink WebkitBoxFlex WebkitColumnCount WebkitOrder'.split(' '),
);
function toStyle(style: object | null | undefined): CSSProperties {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(style ?? {}))
    out[key] = typeof value === 'number' && value !== 0 && !key.startsWith('--') && !UNITLESS.has(key) ? \`\${value}px\` : value;
  return out as CSSProperties;
}`.replaceAll('\\`', '`').replaceAll('\\$', '$');
  const good = `<script lang="ts">
const TONES = { calm: { edge: 'red' }, loud: { edge: 'blue' } };
</script>
<script setup lang="ts">
import type { CSSProperties } from 'vue';
const { tone = 'calm', edge, style } = defineProps<{ tone?: 'calm' | 'loud'; edge?: string; style?: CSSProperties }>();
${helper}
</script>
<template><div :style="toStyle({ borderColor: edge ?? TONES[tone].edge, padding: 4, ...style })">x</div></template>`;

  it('gives numbers their px as React does', () => isSame(react, 'vue', good));
  it('is not the same with another number, without its unit, or in another order', () => {
    says(react, 'vue', changed(good, 'padding: 4', 'padding: 5'), /^differs: `style` of <div>/);
    says(react, 'vue', good.replace('toStyle({ borderColor', '({ borderColor'), /^differs: `style` of <div>/);
    says(react, 'vue', changed(good, 'padding: 4, ...style', '...style, padding: 4'), /^(?:differs|open): `style` of <div>/);
  });
});

describe('rows inside rows', () => {
  const react = `export function Part({ rows, stops }: { rows: string[]; stops: string[] }) { return <ul>{rows.map((row, i) => <li key={i}>{stops.map((stop, n) => <b key={\`\${i}-\${n}\`}>{stop}</b>)}</li>)}</ul>; }`;
  const good = angular('<ul>@for (row of rows(); track $index) {<li>@for (stop of stops(); track $index) {<b>{{ stop }}</b>}</li>}</ul>', 'readonly rows = input.required<string[]>(); readonly stops = input.required<string[]>();');

  it('are known by their place where the row around them is', () => isSame(react, 'angular', good));
  it('are not where the row around them can move', () => {
    says(changed(react, 'key={i}', 'key={row}'), 'angular', changed(good, 'rows(); track $index', 'rows(); track row'), /^(?:differs|open): a row is known again by the same key/);
  });
});

describe('what code writes onto an element by hand, on a phone', () => {
  const react = `export function Part() { return <button type="button" onClick={(event) => { event.currentTarget.dataset.open = ''; }}>x</button>; }`;
  const native = `import { Pressable, Text } from 'react-native';
import { Handed, write } from '../morph-native/element-hand';
export function Part() { return <Handed>{(hand) => <Pressable accessibilityRole="button" ref={hand.ref} onPress={(event) => { write(event.currentTarget, 'data-open', [1]); }}><Text>x</Text></Pressable>}</Handed>; }`;

  it('is written at the same moment to the same element', () => isSame(react, 'react-native', native));
  it('is missed where only one side writes it', () => {
    says(react, 'react-native', changed(native, "write(event.currentTarget, 'data-open', [1]);", ''), /^differs: `click` on <part>/);
    says(changed(react, "event.currentTarget.dataset.open = '';", ''), 'react-native', native, /^differs: `click` on <part>/);
    says(react, 'react-native', changed(native, "'data-open'", "'data-shut'"), /^differs: `click` on <part>/);
  });
});

describe('a style handed to another component', () => {
  const react = `import { Box } from './Box';
export function Part({ i }: { i: number }) { return <Box style={{ width: \`\${70 - i * 12}%\` }} />; }`;
  const good = `<script lang="ts">
import Box from './Box.svelte';
type Props = { i: number };
let { i }: Props = $props();
const UNITLESS = new Set(
  'animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth WebkitLineClamp MozAnimationIterationCount msFlex msFlexGrow msFlexShrink msZoom WebkitFlex WebkitFlexGrow WebkitFlexShrink WebkitBoxFlex WebkitColumnCount WebkitOrder'.split(
    ' ',
  ),
);
/**
 * React style objects as a style attribute: kebab-case names, px on numbers except unitless properties and custom
 * properties. A style string (the \`style\` a parent passes) is kept as it is; later parts win, as later keys of a spread do.
 */
function toStyleString(...parts: (Record<string, unknown> | string | null | undefined)[]): string {
  return parts
    .flatMap((style) => {
      if (!style || typeof style === 'string') return style ? [style] : [];
      return Object.entries(style)
        .filter(([, value]) => value !== undefined && value !== null && value !== false && value !== '')
        .map(([key, value]) => {
          const name = key.startsWith('--')
            ? key
            : key.replace(/[A-Z]/g, (c) => \`-\${c.toLowerCase()}\`).replace(/^(webkit|moz|ms)-/, '-$1-');
          const css =
            typeof value === 'number' && value !== 0 && !key.startsWith('--') && !UNITLESS.has(key)
              ? \`\${value}px\`
              : String(value);
          return \`\${name}: \${css}\`;
        });
    })
    .join('; ');
}
</script>
<Box style={toStyleString({ width: \`\${70 - i * 12}%\` })} />`;

  it('is the same where every length is a text already', () => isSame(react, 'svelte', good));
  it('is another where the text or the helper is', () => {
    says(react, 'svelte', changed(good, '70 - i * 12}%', '70 - i * 13}%'), /^differs: .*style/);
    says(react, 'svelte', changed(good, "style={toStyleString({ width: `${70 - i * 12}%` })}", ''), /^differs: .*style/);
    says(react, 'svelte', changed(good, "typeof value === 'number' && value", "typeof value !== 'number' && value"), /^(?:differs|open): .*style/);
  });
});
