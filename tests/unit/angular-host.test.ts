/**
 * Angular: what a component reads from its surroundings. Icons chosen at run time, a forwarded ref merged into a
 * callback ref, `function`s that read the component, drag data, children spaced by their parent, components named like
 * an Angular API, and components imported through a barrel.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';

async function angular(files: Record<string, string>, entry = 'Entry.tsx'): Promise<{ ng: TargetResult; text: string }> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    return { ng, text: ng.files.map((f) => f.contents).join('\n') };
  } finally {
    p.remove();
  }
}

const loud = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);

test('Angular: an icon chosen from a map of Lucide icons renders as the dynamic icon, in a row too', async () => {
  const { ng, text } = await angular({
    'Entry.tsx': `
import { FileText, Folder, Inbox, type LucideIcon } from 'lucide-react';
const icons: Record<'inbox' | 'document', LucideIcon> = { inbox: Inbox, document: FileText };
export default function Empty({ icon = 'inbox', items }: { icon?: 'inbox' | 'document'; items: { id: string; icon: string }[] }) {
  const Icon = icons[icon];
  return (
    <div>
      <Icon className="h-6 w-6" />
      {items.map((item) => {
        const Row = (item.icon === 'doc' ? FileText : null) ?? Folder;
        return <Row key={item.id} className="h-4 w-4" />;
      })}
    </div>
  );
}
`,
  });
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.deepEqual(loud(ng), []);
  assert.match(text, /<svg \[lucideIcon\]="Icon\(\)" class="h-6 w-6" \/>/);
  assert.match(text, /<svg \[lucideIcon\]="Row" class="h-4 w-4" \/>/);
  assert.match(text, /imports: \[LucideDynamicIcon\]/);
});

test('Angular: a callback ref that also hands the element to the forwarded ref exposes it as el and keeps the rest', async () => {
  const { ng, text } = await angular({
    'Entry.tsx': `
import { forwardRef, useRef } from 'react';
export const Field = forwardRef<HTMLInputElement, { label: string }>(({ label }, ref) => {
  const inner = useRef<HTMLInputElement | null>(null);
  return (
    <label>{label}
      <input
        ref={(node) => {
          inner.current = node;
          if (typeof ref === 'function') ref(node);
          else if (ref) ref.current = node;
        }}
        onFocus={() => inner.current?.select()}
      />
    </label>
  );
});
`,
  });
  assert.ok(ng.validated, loud(ng).join(' | '));
  // the callback only filled two refs with the element, so both are the query itself
  assert.match(text, /public readonly el = viewChild<ElementRef<HTMLInputElement>>\('(\w+)'\)/);
  const mark = /viewChild<ElementRef<HTMLInputElement>>\('(\w+)'\)/.exec(text)?.[1] ?? '';
  // the mark in the template has a name of its own: `#el` would hide the member `el()` there
  assert.notEqual(mark, 'el');
  assert.match(text, new RegExp(`<input\\s+#${mark}\\s+\\(focus\\)="el\\(\\)\\?\\.nativeElement\\?*\\.select\\(\\)"`));
  assert.doesNotMatch(text, /typeof ref/);
});

test('Angular: a function declared in an effect that reads the component becomes an arrow; drag data is as React typed it', async () => {
  const { ng, text } = await angular({
    'Entry.tsx': `
import { useEffect, useState, type DragEvent } from 'react';
export default function Drop({ shortcut = '/' }: { shortcut?: string }) {
  const [files, setFiles] = useState<string[]>([]);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === shortcut) setFiles([]);
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [shortcut]);
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setFiles([...event.dataTransfer.files].map((f) => f.name));
  };
  return <div onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>{files.join(', ')}</div>;
}
`,
  });
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(text, /const onKey = \(event: KeyboardEvent\) => \{/);
  assert.doesNotMatch(text, /function onKey/);
  assert.match(text, /event\.dataTransfer!\.files/);
});

test('Angular: a child component spaced by its parent (space-y) gets a box host; a component named Component keeps its export', async () => {
  const { ng, text } = await angular({
    'Entry.tsx': `
function Title({ text }: { text: string }) {
  const [n] = [text.length];
  return <h3 data-n={n}>{text}</h3>;
}
export const Component = ({ title }: { title: string }) => (
  <div className="space-y-1"><Title text={title} /><Title text="b" /></div>
);
export default Component;
`,
  });
  assert.ok(ng.validated, loud(ng).join(' | '));
  // (M5: Title is its root element, `h3[uiTitle]`: the space reaches it as in React, with no host made a box and
  // nothing to say; a child that keeps its host is still made a box: tests/unit/hostless-angular.test.ts)
  assert.deepEqual(loud(ng), []);
  assert.ok(!ng.diagnostics.some((d) => d.code === 'angular-host-spacing'));
  assert.match(text, /<div class="space-y-1">\s*<h3 uiTitle \[text\]="title\(\)"><\/h3>/);
  assert.match(text, /export \{ ComponentComponent as Component \};/);
  assert.match(text, /@Component\(\{/);
});

test('Angular: a component imported through a barrel renders as its class', async () => {
  const { ng, text } = await angular({
    'Entry.tsx': `
import { Badge } from './ui';
export default function Row({ label }: { label: string }) {
  return <p><Badge text={label} /></p>;
}
`,
    'ui/index.ts': `export { Badge } from './badge';\n`,
    'ui/badge.tsx': `
import { useState } from 'react';
export function Badge({ text }: { text: string }) {
  const [on, setOn] = useState(false);
  return <button type="button" aria-pressed={on} onClick={() => setOn(!on)}>{text}</button>;
}
`,
  });
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.ok(!ng.diagnostics.some((d) => d.code === 'angular-dynamic-tag'), loud(ng).join(' | '));
  // (M5: Badge is its root element, `button[uiBadge]`, through the barrel too)
  assert.match(text, /selector: 'button\[uiBadge\]'/);
  assert.match(text, /<button uiBadge \[text\]="label\(\)"><\/button>/);
});

test('Angular: rest props reach the element: other attributes in restProps, listeners on the host or the element', async () => {
  const { ng, text } = await angular({
    'Button.tsx': `
import type { ButtonHTMLAttributes } from 'react';
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> { tone?: 'plain' | 'loud' }
export function Button({ tone = 'plain', className, children, ...props }: ButtonProps) {
  return <button type="button" className={[tone, className].join(' ')} {...props}>{children}</button>;
}
`,
    'Entry.tsx': `
import { useState } from 'react';
import { Button } from './Button';
export default function Entry() {
  const [count, setCount] = useState(0);
  const [over, setOver] = useState(false);
  return (
    <Button tone="loud" aria-label="Add one" data-count={count} title="Add" onClick={() => setCount(count + 1)} onMouseEnter={() => setOver(true)}>
      {over ? 'Add' : 'Add one'}
    </Button>
  );
}
`,
  });
  assert.deepEqual(loud(ng), []);
  assert.equal(ng.status, 'clean');
  // the child: one input for the rest, set on the element with the common ones
  assert.match(text, /public readonly restProps = input<Record<string, unknown>>\(\{\}\);/);
  assert.match(text, /\.\.\.this\.restProps\(\),/);
  // the parent: its own input (title is a common attribute), the rest in restProps, a click heard as it bubbles
  assert.match(text, /\[restProps\]="\{ 'aria-label': 'Add one', 'data-count': count\(\), 'onMouseEnter': /);
  assert.match(text, /title="Add"/);
  assert.match(text, /\(click\)="count\.set\(count\(\) \+ 1\)"/);
  assert.doesNotMatch(text, /\(onClick\)|\(mouseenter\)/);
});
