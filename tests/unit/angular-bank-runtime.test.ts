/**
 * The Angular template bank (targets/angular/bank): markup outside a component's own template as a value
 * (`{ bank, name, context }`) a directive stamps with no element of its own. The runtime file and banks printed by
 * `bankClass` / `markupValue`, used from a component and from a receiver in another file, each checked by the real
 * Angular compiler (ngtsc, strict templates). Browser proof of the same shapes: the N9 proof (hand-written twin).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as t from '@babel/types';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { MARKUP_NODE, MARKUP_NODE_FILE, MARKUP_NODE_PATH } from '../../src/targets/angular/bank/runtime.js';
import { bankClass, bankName, markupValue } from '../../src/targets/angular/bank/bank.js';
import { print } from '../../src/analyzer/parse.js';
import type { EmittedFile } from '../../src/types.js';

const runtime: EmittedFile = { path: MARKUP_NODE_PATH, contents: MARKUP_NODE_FILE, kind: 'module' };
const api = (name: string): string => name;

async function problems(files: EmittedFile[]): Promise<string[]> {
  return (await compileAngular(files)).problems.map((p) => `${p.path}: ${p.message}`);
}

test('Angular bank: the runtime file compiles on its own, strict', async () => {
  assert.deepEqual(await problems([runtime]), []);
  assert.match(MARKUP_NODE_FILE, new RegExp(`export class ${MARKUP_NODE}\\b`));
  // a node renders where React renders `{node}`: an ng-container anchor, no element
  assert.match(MARKUP_NODE_FILE, /selector: 'ng-container\[morphNode\]'/);
  // banks are created once per application and destroyed with it
  assert.match(MARKUP_NODE_FILE, /providedIn: 'root'/);
  assert.match(MARKUP_NODE_FILE, /ngOnDestroy\(\): void \{\n\s+for \(const ref of this\.banks\.values\(\)\) ref\.destroy\(\);/);
});

test('Angular bank: the bank name is the file name in PascalCase, free in the module', () => {
  assert.equal(bankName('src/components/status-icons.tsx', new Set()), 'StatusIconsMarkup');
  assert.equal(bankName('Icons.tsx', new Set(['IconsMarkup'])), 'IconsMarkup2');
  assert.equal(bankName('3d-card.tsx', new Set()), 'M3dCardMarkup');
});

/** A module as the emitter would print it: a bank, a table of markup values, a helper returning one. */
function iconsModule(): string {
  const bank = bankClass(
    'IconsMarkup',
    [
      { name: 'ok', params: [], markup: '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M3 8l3 3 7-7" stroke="green" fill="none"></path></svg>' },
      // a shape outside an <svg> root keeps its namespace by the svg: prefix
      { name: 'dot', params: [], markup: '<svg:circle cx="8" cy="8" r="6" fill="orange"></svg:circle>' },
      { name: 'renderBadge', params: ['status', 'count'], markup: '<span class="badge" [class.bad]="status === \'bad\'">{{ status }}: {{ count }}</span>' },
      // a template literal's own characters in markup stay literal
      { name: 'odd', params: [], markup: "<code>`{{ '${x}' }}` \\n</code>" },
    ],
    [],
    api,
    'MarkupBank',
  );
  const table = t.variableDeclaration('const', [
    t.variableDeclarator(
      t.identifier('ICONS'),
      t.objectExpression([t.objectProperty(t.identifier('ok'), markupValue('markup', 'IconsMarkup', 'ok', [])), t.objectProperty(t.identifier('dot'), markupValue('markup', 'IconsMarkup', 'dot', []))]),
    ),
  ]);
  const status = t.identifier('status');
  status.typeAnnotation = t.tsTypeAnnotation(t.tsUnionType([t.tsLiteralType(t.stringLiteral('ok')), t.tsLiteralType(t.stringLiteral('bad'))]));
  const count = t.identifier('count');
  count.typeAnnotation = t.tsTypeAnnotation(t.tsNumberKeyword());
  const helper = t.functionDeclaration(t.identifier('renderBadge'), [status, count], t.blockStatement([t.returnStatement(markupValue('markup', 'IconsMarkup', 'renderBadge', ['status', 'count'], t.identifier('count')))]));
  return [
    "import { ChangeDetectionStrategy, Component, TemplateRef, viewChild } from '@angular/core';",
    `import { markup, type MarkupBank } from './${MARKUP_NODE_PATH.replace(/\.ts$/, '')}';`,
    '',
    print(bank),
    '',
    `export ${print(table)}`,
    '',
    `export ${print(helper)}`,
    '',
  ].join('\n');
}

test('Angular bank: a printed bank, its values, a user and a receiver in another file compile together', async () => {
  const icons = iconsModule();
  assert.match(icons, /<ng-template #renderBadge let-status="status" let-count="count">/);
  assert.match(icons, /private readonly dot = viewChild\.required<TemplateRef<object>>\(["']dot["']\);/);
  assert.match(icons, /readonly templates = \{\s*ok: this\.ok,\s*dot: this\.dot,/);
  assert.match(icons, /return markup\(IconsMarkup, "renderBadge", \{\s*status,\s*count\s*\}, count\);/);
  assert.match(icons, /<code>\\`\{\{ '\\\$\{x\}' \}\}\\` \\\\n<\/code>/);
  const panel = `import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { ${MARKUP_NODE}, type MarkupNode } from './markup-node.directive';

@Component({
  selector: 'panel',
  imports: [${MARKUP_NODE}],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: \`<p>Panel: <ng-container [morphNode]="content()" /></p>\`,
})
export class Panel {
  readonly content = input.required<MarkupNode>();
}
`;
  const entry = `import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { ${MARKUP_NODE} } from './markup-node.directive';
import { ICONS, renderBadge } from './icons';
import { Panel } from './panel';

@Component({
  selector: 'entry',
  imports: [${MARKUP_NODE}, Panel],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: \`<button (click)="count.set(count() + 1)"><ng-container [morphNode]="icons.ok" />More</button>
<svg width="16" height="16"><ng-container [morphNode]="icons.dot" /></svg>
<h3><ng-container [morphNode]="renderBadge('ok', count())" /></h3>
<panel [content]="badges()" />\`,
})
export class Entry {
  protected readonly icons = ICONS;
  protected readonly renderBadge = renderBadge;
  protected readonly count = signal(1);
  protected readonly badges = computed(() => ['n=', this.count(), null, renderBadge(this.count() > 1 ? 'bad' : 'ok', this.count())]);
}
`;
  assert.deepEqual(
    await problems([runtime, { path: 'icons.ts', contents: icons, kind: 'module' }, { path: 'panel.ts', contents: panel, kind: 'component' }, { path: 'entry.ts', contents: entry, kind: 'component' }]),
    [],
  );
});

test('Angular bank: declared before the data that names it, a same-file component it uses is a forward reference', async () => {
  const bank = bankClass('FileMarkup', [{ name: 'a', params: [], markup: `<m-chip [label]="'x'" />` }], [{ name: 'Chip', later: true }], api, 'MarkupBank');
  const mod = [
    "import { ChangeDetectionStrategy, Component, TemplateRef, forwardRef, input, viewChild } from '@angular/core';",
    "import { markup, type MarkupBank } from './markup-node.directive';",
    '',
    `export ${print(bank)}`,
    '',
    "export const A = markup(FileMarkup, 'a', {});",
    '',
    "@Component({ selector: 'm-chip', changeDetection: ChangeDetectionStrategy.OnPush, template: `<b>{{ label() }}</b>` })",
    'export class Chip {',
    '  readonly label = input.required<string>();',
    '}',
    '',
  ].join('\n');
  assert.match(mod, /imports: \[forwardRef\(\(\) => Chip\)\]/);
  const { problems: found, outputs } = await compileAngular([runtime, { path: 'file.ts', contents: mod, kind: 'module' }], true);
  assert.deepEqual(found, []);
  // the dependency is read when the bank is first rendered, not when the module loads
  assert.match(outputs.get('file.js') ?? '', /dependencies: \(\) => \[Chip\]/);
});

test('Angular bank: a context name the banked markup reads but the bank does not declare fails the strict check', async () => {
  // the printer is only as safe as its params: a template variable it does not declare is an Angular error
  const bank = bankClass('BadMarkup', [{ name: 'oops', params: [], markup: '<b>{{ missing }}</b>' }], [], api, 'MarkupBank');
  const mod = ["import { ChangeDetectionStrategy, Component, TemplateRef, viewChild } from '@angular/core';", "import { type MarkupBank } from './markup-node.directive';", '', `export ${print(bank)}`, ''].join('\n');
  const found = await problems([runtime, { path: 'bad.ts', contents: mod, kind: 'module' }]);
  assert.equal(found.length, 1);
  assert.match(found[0] ?? '', /^bad\.ts: .*missing/);
});
