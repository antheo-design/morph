import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

const CARD = [
  "import { useEffect, useRef, useState } from 'react';",
  "import './card.css';",
  'export interface Item { id: string; label: string; done?: boolean }',
  'export interface CardProps {',
  '  title: string;',
  '  items?: Item[];',
  '  accent?: string;',
  '  onToggle?: (id: string) => void;',
  '  onClose?: () => void;',
  '  children?: React.ReactNode;',
  '}',
  'function Badge({ count }: { count: number }) { return <span className="badge">{count}</span>; }',
  "export function Card({ title, items = [], accent = '#0af', onToggle, onClose, children }: CardProps) {",
  '  const [open, setOpen] = useState(true);',
  '  const listRef = useRef<HTMLUListElement>(null);',
  '  const left = items.filter((i) => !i.done).length;',
  '  useEffect(() => {',
  '    if (!open) return;',
  "    const id = setTimeout(() => listRef.current?.scrollTo(0, 0), 10);",
  '    return () => clearTimeout(id);',
  '  }, [open]);',
  '  return (',
  '    <section className="card" style={{ borderColor: accent, padding: 12 }}>',
  '      <header>',
  '        <h2>{title}</h2>',
  '        <Badge count={left} />',
  '        <button type="button" onClick={() => setOpen((o) => !o)}>{open ? "Hide" : "Show"}</button>',
  '        {onClose && <button type="button" onClick={onClose}>Close</button>}',
  '      </header>',
  '      {open && (',
  '        <ul ref={listRef}>',
  '          {items.map((item) => {',
  "            const mark = item.done ? 'x' : 'o';",
  '            return <li key={item.id} onClick={() => onToggle?.(item.id)}>{mark} {item.label}</li>;',
  '          })}',
  '        </ul>',
  '      )}',
  '      {children}',
  '    </section>',
  '  );',
  '}',
  '',
].join('\n');

test('Angular: a standalone signal component with idiomatic inputs, outputs, control flow and one file', async () => {
  const p = tempProject({ 'Card.tsx': CARD, 'card.css': '.card { border: 1px solid; }\n' });
  try {
    const r = await compile(p.file('Card.tsx'), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng?.validated, JSON.stringify(ng?.diagnostics));
    assert.deepEqual(ng.files.map((f) => f.path).sort(), ['card.css', 'card.ts'], 'one component file beside its stylesheet');
    const src = ng.files.find((f) => f.path === 'card.ts')?.contents ?? '';
    // the real Angular compiler, strict templates
    const checked = await compileAngular(ng.files);
    assert.deepEqual(checked.problems, []);
    // decorator: standalone (the default), OnPush, no wrapper box, the stylesheet global as in React
    assert.match(src, /@Component\(\{\s*selector: 'ui-card',/);
    assert.match(src, /changeDetection: ChangeDetectionStrategy\.OnPush/);
    assert.match(src, /style: 'display: contents'/);
    assert.match(src, /styleUrl: '\.\/card\.css'/);
    assert.match(src, /encapsulation: ViewEncapsulation\.None/);
    assert.match(src, /export class Card \{/);
    // props: inputs with defaults or required; a callback the code tests for stays a function input, the other is an output
    assert.match(src, /readonly title = input\.required<string>\(\)/);
    assert.match(src, /readonly items = input<Item\[\]>\(\[\]\)/);
    assert.match(src, /readonly accent = input\('#0af'\)/);
    // `toggle` is a DOM event name: the output keeps `on`, so a (toggle) listener never also catches the native event
    assert.match(src, /readonly onToggle = output<string>\(\)/);
    assert.match(src, /readonly onClose = input<\(\) => void>\(\)/);
    // state, derived value, element ref
    assert.match(src, /readonly open = signal\(true\)/);
    assert.match(src, /readonly left = computed\(\(\) => this\.items\(\)\.filter\(\(i\) => !i\.done\)\.length\)/);
    assert.match(src, /listRef = viewChild<ElementRef<HTMLUListElement>>\('listRef'\)/);
    // an effect with dependencies: tracked reads, an untracked body, the cleanup registered
    assert.match(src, /afterRenderEffect\(\(onCleanup\) => \{\s*const open = this\.open\(\);\s*untracked\(/);
    assert.match(src, /onCleanup\(\(\) => clearTimeout\(id\)\)/);
    // the template: control flow, track by key, @let for a row local, events as statements, ng-content
    assert.match(src, /@if \(open\(\)\) \{/);
    assert.match(src, /@for \(item of items\(\); track item\.id\) \{\s*@let mark = item\.done \? 'x' : 'o';/);
    assert.match(src, /\(click\)="open\.update\(o => !o\)"/);
    assert.match(src, /\(click\)="onToggle\.emit\(item\.id\)"/);
    // (M5: each interpolation beside text is its own text node, as React renders it)
    assert.match(src, /<ng-container>\{\{ mark \}\}<\/ng-container>&ngsp;<ng-container>\{\{ item\.label \}\}<\/ng-container>/);
    assert.match(src, /@if \(onClose\(\)\) \{/);
    assert.match(src, /<ul #listRef>/);
    assert.match(src, /<ng-content \/>/);
    // styles: a fixed value as an attribute (React's px), a dynamic one as a style binding
    assert.match(src, /style="padding: 12px"/);
    assert.match(src, /\[style\.border-color\]="accent\(\)"/);
    // the small private part is written in place, with no class of its own
    assert.match(src, /<span class="badge">\{\{ left\(\) \}\}<\/span>/);
    assert.doesNotMatch(src, /class Badge/);
  } finally {
    p.remove();
  }
});

test('Angular: props spread onto a child are bound one by one, keeping the child default for an unset prop', async () => {
  const p = tempProject({
    'Loader.tsx': [
      'interface LoaderProps { size?: number; speed?: number; label?: string }',
      'function Dots({ size = 24, speed = 1, label }: LoaderProps) {',
      '  return <div role="img" aria-label={label} style={{ width: size, animationDuration: `${1 / speed}s` }} />;',
      '}',
      'export function Loader(props: LoaderProps) {',
      '  const { size = 48 } = props;',
      '  return <div className="frame"><Dots {...props} size={size} /></div>;',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Loader.tsx'), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng?.validated, JSON.stringify(ng?.diagnostics));
    const src = ng.files[0]?.contents ?? '';
    // (M5: Dots is its root element, `div[uiDots]`)
    assert.match(src, /<div uiDots[^>]*\[speed\]="speed\(\) \?\? 1"/);
    assert.match(src, /\[label\]="label\(\)"/);
    assert.match(src, /\[size\]="size\(\)"/);
    assert.match(src, /readonly size = input\(48\)/);
  } finally {
    p.remove();
  }
});
