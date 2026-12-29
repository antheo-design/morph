import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { At } from '../../../src/form/types.js';
import { component, read, unitsOf } from './samples.js';

/**
 * What has no exact place in the form is reported where it stands and never read as something close to it. Each case says
 * what is reported and which piece of the file the report points at.
 */
interface Refusal {
  template: string;
  members?: string;
  more?: { imports?: string; meta?: string; above?: string };
  /** the code of the report, and the source it covers */
  lost: Record<string, string>;
}

const CASES: Record<string, Refusal> = {
  // the class
  'an input read while the class is made': { template: '{{ first }}', members: '  readonly size = input(1);\n  protected readonly first = this.size() * 2;', lost: { 'angular-input-early': 'protected readonly first = this.size() * 2;' } },
  'a plain field that changes and is shown': { template: '<button (click)="n = n + 1">{{ n }}</button>', members: '  protected n = 0;', lost: { 'angular-field-shown': 'protected n = 0;' } },
  'a signal handed on as it is': { template: 'a', members: '  private readonly n = signal(0);\n  protected go() { console.log(this.n); }', lost: { 'angular-signal-value': 'this.n' } },
  'a static member': { template: 'a', members: '  static count = 0;', lost: { 'angular-static': 'static count = 0;' } },
  'an input that changes what it is given': { template: '{{ on() }}', members: '  readonly on = input(false, { transform: (x: unknown) => !!x });', lost: { 'angular-input-transform': 'readonly on = input(false, { transform: (x: unknown) => !!x });' } },
  'something injected that the project does not show': { template: 'a', members: "  private readonly http = inject(HttpClient);", more: { imports: "import { HttpClient } from '@angular/common/http';" }, lost: { 'angular-inject': 'private readonly http = inject(HttpClient);' } },
  'an option nobody here knows': { template: '{{ n() }}', members: '  protected readonly n = signal(0, { equal: () => false });', lost: { 'angular-signal-options': 'protected readonly n = signal(0, { equal: () => false });' } },
  'a token with no value for where nobody provides it': { template: 'a', more: { above: "const Theme = new InjectionToken<string>('Theme');" }, lost: { 'angular-shared-state': "Theme = new InjectionToken<string>('Theme')" } },
  'a service that is provided': { template: 'a', more: { meta: 'providers: [Store],', above: '@Injectable()\nclass Store {}' }, lost: { 'angular-class': '@Injectable()\nclass Store {}', 'angular-providers': 'providers: [Store]' } },
  // the template
  'a pipe': { template: '{{ n() | number }}', members: '  protected readonly n = signal(0);', lost: { 'angular-template-code': 'n() | number' } },
  'a name nothing declares': { template: '{{ nobody }}', lost: { 'angular-unknown-name': 'nobody' } },
  'a tag nothing imports': { template: '<x-box>a</x-box>', lost: { 'angular-unknown-tag': '<x-box>a</x-box>' } },
  'a directive of a package': { template: '<p [ngClass]="a">b</p>', members: "  protected readonly a = 'x';", more: { imports: "import { NgClass } from '@angular/common';", meta: 'imports: [NgClass],' }, lost: { 'angular-directive': '<p [ngClass]="a">b</p>', 'angular-dom-property': '[ngClass]="a"' } },
  'text of markup': { template: '<p [innerHTML]="a"></p>', members: "  protected readonly a = '<b>x</b>';", lost: { 'angular-inner-html': '[innerHTML]="a"' } },
  'a listener on the window, from an element': { template: '<p (window:resize)="go()">a</p>', members: '  protected go() {}', lost: { 'angular-global-listener': '(window:resize)="go()"' } },
  'a property no attribute stands for': { template: '<input [indeterminate]="a" />', members: '  protected readonly a = true;', lost: { 'angular-dom-property': '[indeterminate]="a"' } },
  'an attribute bound twice': { template: '<p [title]="a" [attr.title]="b">c</p>', members: "  protected readonly a = 'x';\n  protected readonly b = 'y';", lost: { 'angular-bound-twice': '[attr.title]="b"' } },
  'the first of several elements of a list': {
    template: '@for (x of list; track x) {<p #row>{{ x }}</p>}',
    members: "  protected readonly list = [1];\n  private readonly row = viewChild<ElementRef<HTMLElement>>('row');\n  constructor() {\n    afterNextRender(() => {\n      this.row()?.nativeElement.focus();\n    });\n  }",
    lost: { 'angular-reference-list': '#row' },
  },
  'a class on the element around a component': {
    template: '<ui-b class="wide" />',
    more: { meta: 'imports: [B],', above: "@Component({ selector: 'ui-b', host: { style: 'display: contents' }, template: 'b' })\nclass B {}" },
    lost: { 'angular-host-attribute': 'class="wide"' },
  },
  'a component without a box straight inside an element that spaces what is in it': {
    template: '<div class="md:space-y-2"><p>a</p><ui-b /></div>',
    more: { meta: 'imports: [B],', above: "@Component({ selector: 'ui-b', host: { style: 'display: contents' }, template: 'b' })\nclass B {}" },
    lost: { 'angular-host-spacing': '<ui-b />' },
  },
  'an input written out as an attribute the browser knows': {
    template: '<ui-b title="a" />',
    more: { meta: 'imports: [B],', above: "@Component({ selector: 'ui-b', host: { style: 'display: contents' }, template: '{{ title() }}' })\nclass B {\n  readonly title = input('');\n}" },
    lost: { 'angular-input-attribute': 'title="a"' },
  },
  'a template nobody is handed': { template: '<ng-template #row><b>a</b></ng-template>', lost: { 'angular-template': '<ng-template #row><b>a</b></ng-template>' } },
  'content for a component that shows none': {
    template: '<ui-b>text</ui-b>',
    more: { meta: 'imports: [B],', above: "@Component({ selector: 'ui-b', host: { style: 'display: contents' }, template: 'b' })\nclass B {}" },
    lost: { 'angular-content': 'text' },
  },
  // the decorator
  'a shadow tree of its own': { template: 'a', more: { meta: 'encapsulation: ViewEncapsulation.ShadowDom,', imports: "import { ViewEncapsulation } from '@angular/core';" }, lost: { 'angular-encapsulation': 'encapsulation: ViewEncapsulation.ShadowDom' } },
  'a style for the element around the component': { template: 'a', more: { meta: 'styles: `:host { color: red }`,' }, lost: { 'angular-host-style': 'styles: `:host { color: red }`' } },
};

const covered = (code: string, at: At): string => {
  const lines = code.split('\n').slice(at.line - 1, at.endLine);
  lines[lines.length - 1] = lines.at(-1)!.slice(0, at.endColumn);
  return lines.join('\n').slice(at.column);
};

for (const [what, { template, members = '', more = {}, lost }] of Object.entries(CASES)) {
  test(`${what} is reported where it stands`, () => {
    const code = component(template, members, more);
    assert.deepEqual(Object.fromEntries(read(code).unread.map((u) => [u.code, covered(code, u.at)])), lost);
  });
}

test('a component an element spaces is read when it has a box there, and so is one the space does not reach', () => {
  const above = "@Component({ selector: 'ui-b', host: { style: 'display: contents' }, template: 'b' })\nclass B {}";
  for (const template of [`<div class="space-y-2"><p>a</p><ui-b [style.display]="'block'" /></div>`, '<div class="space-y-2"><p>a</p><ui-b style="display: block" /></div>', '<div class="space-y-2"><p><ui-b /></p></div>', '<div class="whitespace-y"><ui-b /></div>']) {
    assert.deepEqual(read(component(template, '', { meta: 'imports: [B],', above })).unread, [], template);
  }
});

test('a template Angular cannot parse is reported at the place Angular names', () => {
  const { unread } = read(component('<p>@if (a) {<b></p>'));
  assert.ok(unread.some((u) => u.code === 'angular-template-syntax' && u.at.line === 4), JSON.stringify(unread));
});

test('a class that is no component of this kind is reported', () => {
  const code = `import { Pipe } from '@angular/core';\n@Pipe({ name: 'up' })\nexport class Up {\n  transform(x: string) {\n    return x.toUpperCase();\n  }\n}\n`;
  assert.equal(read(code).unread.length, 1);
});

test('state outside any component is one for all of them, and is reported', () => {
  const units = unitsOf({ 'store.ts': "import { signal } from '@angular/core';\nexport const open = signal(false);\n" });
  assert.deepEqual(units.get('store.ts')!.unread.map((u) => u.code), ['angular-shared-state']);
});
