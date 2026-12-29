import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { writeCompiled } from '../../src/live/component.js';

const component = (template: string, more = ''): string => `import { Component, signal } from '@angular/core';
@Component({ selector: 'app-count', template: \`${template}\` })
export class Count {
  readonly n = signal(0);
  add() { this.n.update((v) => v + 1); }
  ${more}
}
`;

describe('live: the files of an Angular version', () => {
  const root = mkdtempSync(join(tmpdir(), 'morph-live-ng-'));
  after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const write = (name: string, contents: string): Promise<{ code: string; severity: string; message: string }[]> => writeCompiled([{ path: 'count.ts', kind: 'component', contents }], join(root, name), root);

  it('are compiled, and only that is written', async () => {
    assert.deepEqual(await write('fine', component('<button (click)="add()">{{ n() }}</button>')), []);
    assert.match(readFileSync(join(root, 'fine/count.js'), 'utf8'), /defineComponent\(/);
    assert.ok(!existsSync(join(root, 'fine/count.ts')));
  });

  it('run when only a type does not fit, which is said', async () => {
    const notes = await write('typed', component('<button (click)="add($event)">{{ n() }}</button>'));
    assert.deepEqual(notes.map((d) => [d.code, d.severity, d.message]), [['angular-types', 'warning', 'An Angular build stops at count.ts: Expected 0 arguments, but got 1.']]);
    assert.match(readFileSync(join(root, 'typed/count.js'), 'utf8'), /defineComponent\(/);
  });

  it('are refused when the compiler makes no component of one', async () => {
    await assert.rejects(write('broken', component('<button (click)="add(">{{ n() }</button>')), /^MorphError: count\.ts: |count\.ts: /);
    assert.ok(!existsSync(join(root, 'broken')));
  });
});
