/**
 * A component rendered inside <svg>. An Angular component's host is an element, and a browser draws no shape inside an
 * element the SVG namespace does not know. A component of the file rendered only inside SVG content (and exported to
 * no other file) takes an SVG <g> as its host: the parent writes `<svg:g uiDot …>`, the selector is `g[uiDot]`, and
 * the shapes of its template are written by their namespace. Where one host form cannot serve every place the
 * component is rendered, the conversion says so (never `clean`), and the refused output still compiles.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

const DOT = `
import { useState } from 'react';
function Dot({ cx, cy, r, glow }: { cx: number; cy: number; r: number; glow: boolean }) {
  const [timing] = useState(() => ({ delay: Math.random() * 5 }));
  return <circle cx={cx} cy={cy} r={r} fill={glow ? 'url(#glow)' : 'currentColor'} data-delay={timing.delay} />;
}
`;

const PATTERN = `
export function DotPattern({ count = 4, cr = 1, glow = false }: { count?: number; cr?: number; glow?: boolean }) {
  const dots = Array.from({ length: count }, (_, i) => ({ x: i * 16 + 1, y: 1 }));
  return (
    <svg aria-hidden="true">
      <foreignObject width="10" height="10"><span>label</span></foreignObject>
      {dots.map((dot) => (
        <Dot key={\`\${dot.x}-\${dot.y}\`} cx={dot.x} cy={dot.y} r={cr} glow={glow} />
      ))}
    </svg>
  );
}
`;

/** A class declaration at the start of a line (a component no other file renders is not exported). */
const declares = (name: string): RegExp => new RegExp(`^(?:export )?class ${name} `, 'm');

function fileOf(files: { path: string; contents: string }[], name: string): string {
  const f = files.find((x) => x.path.endsWith('.ts') && declares(name).test(x.contents));
  assert.ok(f, `no file declares ${name}: ${files.map((x) => x.path).join(', ')}`);
  return f.contents;
}

/** The decorator and template of one class of a file. */
function classOf(code: string, name: string): string {
  const at = code.search(declares(name));
  const start = code.lastIndexOf('@Component(', at);
  assert.ok(at > 0 && start >= 0, `no @Component for ${name}`);
  return code.slice(start, at);
}

test('Angular SVG: a component rendered only inside <svg> is drawn on an SVG <g> host, and compiles to SVG elements', async () => {
  const p = tempProject({ 'Entry.tsx': DOT + PATTERN });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'], validate: false });
    const ng = r.targets[0];
    assert.ok(ng);
    const shown = ng.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | ');
    assert.ok(!ng.diagnostics.some((d) => d.code === 'angular-svg-child'), shown);
    const host = ng.diagnostics.filter((d) => d.code === 'angular-svg-host');
    assert.equal(host.length, 1, shown);
    assert.equal(host[0]?.severity, 'info');
    assert.match(host[0]?.message ?? '', /^Dot is drawn inside <svg>: its host is an SVG <g uiDot>.*one <g> more/);
    assert.notEqual(ng.status, 'unsupported', shown);
    const code = fileOf(ng.files, 'Dot');
    const dot = classOf(code, 'Dot');
    const pattern = classOf(code, 'DotPattern');
    // the child: selected on the <g>, no display: contents (a <g> draws no box), its root shape written by its namespace
    assert.match(dot, /selector: 'g\[uiDot\]'/);
    assert.doesNotMatch(dot, /display: contents/);
    assert.match(dot, /<svg:circle\s/);
    // the parent: writes the <g> host inside its <svg>, with the inputs bound; the foreignObject's HTML stays HTML
    assert.match(pattern, /selector: 'ui-dot-pattern'/);
    assert.match(pattern, /display: contents/);
    assert.match(pattern, /<svg:g uiDot \[cx\]="dot\.x" \[cy\]="dot\.y" \[r\]="cr\(\)" \[glow\]="glow\(\)"/);
    assert.match(pattern, /<foreignObject width="10" height="10">\s*<span>label<\/span>\s*<\/foreignObject>/);
    assert.doesNotMatch(pattern, /ui-dot[ >/]/);
    // the real compiler: no problem, the parent matches the child on the <g> (an SVG element), the child's circle is SVG
    const { problems, outputs } = await compileAngular(ng.files, true);
    assert.deepEqual(problems.map((x) => `${x.path}: ${x.message}`), []);
    const js = [...outputs.values()].join('\n');
    assert.match(js, /selectors: \[\["g", "uiDot", ""\]\]/);
    assert.match(js, /ɵɵnamespaceSVG\(\);[^;]*\(0, "circle"/);
    assert.match(js, /dependencies: \[Dot\]/);
  } finally {
    p.remove();
  }
});

test('Angular SVG: a static prop on a <g> host is bound as an input, never left on the <g> for its shapes to inherit', async () => {
  const p = tempProject({
    'Entry.tsx': `
import { useState } from 'react';
function Mark({ fill, x }: { fill: string; x: number }) {
  const [size] = useState(4);
  return <rect x={x} y={0} width={size} height={size} fill={fill} />;
}
export function Marks() {
  return <svg width="20" height="8"><Mark fill="red" x={0} /><g><Mark fill="blue" x={8} /></g></svg>;
}
`,
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'], validate: false });
    const ng = r.targets[0];
    assert.ok(ng);
    const code = fileOf(ng.files, 'Mark');
    const marks = classOf(code, 'Marks');
    assert.match(marks, /<svg:g uiMark \[fill\]="'red'" \[x\]="0" \/>/);
    // under an SVG element of the parent's template the namespace is passed on: the <g> host is still written by it
    assert.match(marks, /<g>\s*<svg:g uiMark \[fill\]="'blue'" \[x\]="8" \/>\s*<\/g>/);
    assert.match(classOf(code, 'Mark'), /<svg:rect\s/);
    const { problems } = await compileAngular(ng.files);
    assert.deepEqual(problems.map((x) => `${x.path}: ${x.message}`), []);
  } finally {
    p.remove();
  }
});

test('Angular SVG: a <g> host renders another component inside SVG: that one is a <g> host too; nested shapes inherit the namespace', async () => {
  const p = tempProject({
    'Entry.tsx': `
import { useState } from 'react';
function Tick({ x }: { x: number }) {
  const [length] = useState(4);
  return <line x1={x} x2={x} y1={0} y2={length} stroke="currentColor" />;
}
function Axis({ ticks }: { ticks: number[] }) {
  const [label] = useState('axis');
  return (
    <>
      <text x={0} y={12}>{label}</text>
      <g className="ticks">{ticks.map((x) => <Tick key={x} x={x} />)}</g>
    </>
  );
}
export function Chart() {
  return <svg width="40" height="16"><Axis ticks={[0, 10, 20]} /></svg>;
}
`,
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'], validate: false });
    const ng = r.targets[0];
    assert.ok(ng);
    const shown = ng.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | ');
    assert.ok(!ng.diagnostics.some((d) => d.code === 'angular-svg-child'), shown);
    assert.deepEqual(ng.diagnostics.filter((d) => d.code === 'angular-svg-host').map((d) => d.message.split(' ')[0]).sort(), ['Axis', 'Tick']);
    const code = fileOf(ng.files, 'Axis');
    const axis = classOf(code, 'Axis');
    assert.match(axis, /selector: 'g\[uiAxis\]'/);
    // at the top of a <g> host's template every element is written by its namespace (<text> too); below, it inherits
    assert.match(axis, /<svg:text [^>]*>[^<]*label\(\)[^<]*<\/svg:text>/);
    assert.match(axis, /<svg:g class="ticks">/);
    assert.match(axis, /<svg:g uiTick \[x\]="x" \/>/);
    assert.match(classOf(code, 'Tick'), /<svg:line\s/);
    const { problems } = await compileAngular(ng.files);
    assert.deepEqual(problems.map((x) => `${x.path}: ${x.message}`), []);
  } finally {
    p.remove();
  }
});

test('Angular SVG: Framer Motion on a <g> host\'s shape keeps the [motion] directive on the SVG element, and compiles', async () => {
  const p = tempProject({
    'Entry.tsx': `
import { useState } from 'react';
import { motion } from 'motion/react';
function Pulse({ cx }: { cx: number }) {
  const [r] = useState(2);
  return <motion.circle cx={cx} cy={4} r={r}initial={{ opacity: 0.4 }} animate={{ opacity: 1 }} transition={{ duration: 1 }} />;
}
export function Pulses() {
  return <svg width="20" height="8">{[2, 10].map((x) => <Pulse key={x} cx={x} />)}</svg>;
}
`,
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'], validate: false });
    const ng = r.targets[0];
    assert.ok(ng);
    const shown = ng.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | ');
    assert.ok(!ng.diagnostics.some((d) => d.severity === 'error'), shown);
    const code = fileOf(ng.files, 'Pulse');
    assert.match(classOf(code, 'Pulse'), /<svg:circle [^>]*\[motion\]=/);
    assert.match(classOf(code, 'Pulses'), /<svg:g uiPulse \[cx\]="x" \/>/);
    const { problems } = await compileAngular(ng.files);
    assert.deepEqual(problems.map((x) => `${x.path}: ${x.message}`), []);
  } finally {
    p.remove();
  }
});

test('Angular SVG: a component rendered both inside and outside <svg> has no one host form: refused with angular-svg-child, and compiles', async () => {
  const p = tempProject({
    'Entry.tsx':
      DOT +
      `
export function DotPattern({ glow = false }: { glow?: boolean }) {
  return (
    <div>
      <svg aria-hidden="true"><Dot cx={1} cy={1} r={1} glow={glow} /></svg>
      <Dot cx={2} cy={2} r={1} glow={glow} />
    </div>
  );
}
`,
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'], validate: false });
    const ng = r.targets[0];
    assert.ok(ng);
    const found = ng.diagnostics.filter((d) => d.code === 'angular-svg-child');
    assert.equal(found.length, 1, ng.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | '));
    assert.equal(found[0]?.severity, 'error');
    assert.equal(found[0]?.line, 11);
    assert.match(found[0]?.message ?? '', /^<Dot> is rendered inside <svg>: an Angular component's host element \(<ui-dot>\) is not an SVG element/);
    assert.match(found[0]?.message ?? '', /this file renders it outside <svg> too, and one Angular component has one host element/);
    assert.ok(!ng.diagnostics.some((d) => d.code === 'angular-svg-host'));
    assert.equal(ng.status, 'unsupported');
    const { problems } = await compileAngular(ng.files);
    assert.deepEqual(problems.map((x) => `${x.path}: ${x.message}`), []);
  } finally {
    p.remove();
  }
});

test('Angular SVG: an exported component rendered inside <svg> keeps its element host (another file may render it elsewhere): refused', async () => {
  const p = tempProject({ 'Entry.tsx': DOT.replace('function Dot(', 'export function Dot(') + PATTERN });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'], validate: false });
    const ng = r.targets[0];
    assert.ok(ng);
    const found = ng.diagnostics.filter((d) => d.code === 'angular-svg-child');
    assert.equal(found.length, 1, ng.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | '));
    assert.match(found[0]?.message ?? '', /it is exported, and a file that renders it outside <svg> needs its element host/);
    assert.equal(ng.status, 'unsupported');
  } finally {
    p.remove();
  }
});

test('Angular SVG: a component inside <foreignObject>, or holding its own <svg>, is no SVG child', async () => {
  const p = tempProject({
    'Entry.tsx': `
import { useState } from 'react';
function Label({ text }: { text: string }) {
  const [shown] = useState(true);
  return shown ? <span>{text}</span> : null;
}
function Icon({ size }: { size: number }) {
  const [on] = useState(true);
  return <svg width={size} height={size}><circle cx={1} cy={1} r={on ? 1 : 0} /></svg>;
}
export function Card({ text }: { text: string }) {
  return (
    <div>
      <svg><foreignObject width="40" height="20"><Label text={text} /></foreignObject></svg>
      <Icon size={12} />
    </div>
  );
}
`,
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'], validate: false });
    const ng = r.targets[0];
    assert.ok(ng);
    assert.ok(!ng.diagnostics.some((d) => d.code === 'angular-svg-child' || d.code === 'angular-svg-host'), ng.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | '));
  } finally {
    p.remove();
  }
});
