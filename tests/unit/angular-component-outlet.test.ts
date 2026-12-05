/**
 * A component held in a value and rendered as a tag, on Angular: a prop React types as a component (`ElementType`,
 * `ComponentType<P>`) or a local whose value is a component of this conversion (or a choice of them) is created by
 * NgComponentOutlet, its props set as the component's inputs. What the outlet cannot pass (a handler, children) keeps an
 * error that says why.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

const errors = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code}: ${d.message}`);

async function angular(source: string): Promise<{ ng: TargetResult; code: string; problems: string[] }> {
  const p = tempProject({ 'Entry.tsx': source });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'], validate: false });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    const { problems } = await compileAngular(ng.files, false, p.dir);
    return { ng, code: ng.files.map((f) => f.contents).join('\n'), problems: problems.map((x) => `${x.path}: ${x.message}`) };
  } finally {
    p.remove();
  }
}

test('Angular: a component passed as a prop renders through NgComponentOutlet with its props as inputs', async () => {
  const { ng, code, problems } = await angular(`
import type { ElementType, ComponentType } from 'react';

export function Badge({ label, className }: { label: string; className?: string }) {
  return <span className={className}>{label}</span>;
}

export function Card({ Icon, Mark = Badge, title }: { Icon: ElementType; Mark?: ComponentType<{ label: string; className?: string }>; title: string }) {
  return (
    <div className="card">
      <Icon className="h-12 w-12" />
      <Mark label={title} className="mark" />
      <h3>{title}</h3>
    </div>
  );
}
`);
  assert.deepEqual(errors(ng), []);
  assert.deepEqual(problems, []);
  assert.match(code, /import \{ NgComponentOutlet \} from '@angular\/common';/);
  assert.match(code, /imports: \[NgComponentOutlet\]/);
  assert.ok(code.includes(`<ng-container [ngComponentOutlet]="Icon()" [ngComponentOutletInputs]="{ className: 'h-12 w-12' }" />`));
  assert.ok(code.includes(`<ng-container [ngComponentOutlet]="Mark()" [ngComponentOutletInputs]="{ label: title(), className: 'mark' }" />`));
  assert.match(code, /public readonly Icon = input\.required<Type<unknown>>\(\);/);
});

test('Angular: a local choosing between components of the file and an optional component prop render through the outlet', async () => {
  const { ng, code, problems } = await angular(`
import * as React from 'react';

function Wide({ title }: { title: string }) {
  return <section className="wide">{title}</section>;
}
function Narrow({ title }: { title: string }) {
  return <aside className="narrow">{title}</aside>;
}

export function Panel({ wide = false, title, Badge }: { wide?: boolean; title: string; Badge?: React.ComponentType<{ className?: string }> }) {
  const Body = wide ? Wide : Narrow;
  return (
    <div>
      <Body title={title} />
      {Badge && <Badge className="badge" />}
    </div>
  );
}
`);
  assert.deepEqual(errors(ng), []);
  assert.deepEqual(problems, []);
  // the classes the local chooses between are kept (no template renders them by selector) and not imported
  assert.match(code, /^class Wide \{/m);
  assert.match(code, /^class Narrow \{/m);
  assert.match(code, /imports: \[NgComponentOutlet\],/);
  assert.ok(code.includes('protected readonly Body = computed(() => (this.wide() ? Wide : Narrow));'));
  assert.ok(code.includes(`<ng-container [ngComponentOutlet]="Body()" [ngComponentOutletInputs]="{ title: title() }" />`));
  // an optional prop with no default: undefined is the outlet's null
  assert.ok(code.includes(`<ng-container [ngComponentOutlet]="Badge() ?? null" [ngComponentOutletInputs]="{ className: 'badge' }" />`));
});

test('Angular: a handler or children on a component chosen at run time keep an error naming the outlet', async () => {
  const { ng, code } = await angular(`
import type { ComponentType, ReactNode } from 'react';

export function Row({ Item, Wrap, onPick }: { Item: ComponentType<{ onPick: () => void }>; Wrap: ComponentType<{ children: ReactNode }>; onPick: () => void }) {
  return (
    <div>
      <Item onPick={onPick} />
      <Wrap><b>hi</b></Wrap>
    </div>
  );
}
`);
  const errs = errors(ng);
  assert.ok(errs.some((e) => e.startsWith('angular-dynamic-tag: <Item> is a component chosen at run time') && e.includes('onPick would be an output, and the outlet sets inputs only')), errs.join('\n'));
  assert.ok(errs.some((e) => e.startsWith('angular-dynamic-tag: <Wrap> is a component chosen at run time') && e.includes('takes no template content as children')), errs.join('\n'));
  assert.ok(!code.includes('NgComponentOutlet'), 'nothing converted, nothing imported');
});
