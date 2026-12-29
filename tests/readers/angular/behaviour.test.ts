import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as t from '@babel/types';
import { generate } from '../../../src/analyzer/parse.js';
import { checkForm } from '../../../src/form/check.js';
import type { FormUnit } from '../../../src/form/types.js';
import { NO_PAGE } from '../page.js';
import { CALLED, firstDifference, type Difference } from '../side-by-side.js';
import { plainly, playAngular, playForm } from './beside.js';
import { component, samples, unitsOf, unreadIn } from './samples.js';

/**
 * Whether what was read is what the file means. Angular runs the file and React runs its form; both are pressed, typed into
 * and left in the same way, and the page and the calls that were made are compared after each action.
 */
interface Shown {
  files: Record<string, string>;
  props?: Record<string, unknown>;
  actions?: number;
}

async function compare({ files, props = {}, actions = 24 }: Shown, change?: (unit: FormUnit) => void): Promise<{ difference: Difference | null; pages: number }> {
  const units = unitsOf(files);
  assert.deepEqual(unreadIn(units), []);
  for (const [file, unit] of units) assert.deepEqual(checkForm(unit), [], file);
  const sample = { files, main: 'main.ts', props, actions };
  const written = plainly(await playAngular(sample, units));
  change?.(units.get('main.ts')!);
  const read = plainly(await playForm(sample, units));
  assert.ok(!written.log[0]!.page.includes('\nerror '), `the component itself does not render: ${written.log[0]!.page}`);
  return { difference: firstDifference(written, read), pages: new Set(written.log.map((l) => l.page)).size };
}

for (const s of samples()) {
  test(`${s.id} does the same from its form as in Angular`, { skip: NO_PAGE }, async () => {
    const [main] = unitsOf(s.files).get('main.ts')!.components.slice(-1);
    // what a sample cannot do without, where a word will not do
    const rows = { rows: [{ id: 'a', kind: 'note', text: 'Ada', value: 2, tags: ['x', 'y'] }, { id: 'b', kind: 'sum', text: 'Bo', value: 3, tags: [] }, { id: 'c', kind: 'other', text: '', value: 1, tags: ['z'] }] };
    const required = Object.fromEntries(main!.props.filter((p) => !p.optional && !p.fallback && p.name !== 'children' && !/^on[A-Z]/.test(p.name)).map((p) => [p.name, 'x']));
    const events = Object.fromEntries(main!.props.filter((p) => /^on[A-Z]/.test(p.name)).map((p) => [p.name, CALLED]));
    const { difference, pages } = await compare({ files: s.files, props: { ...required, ...(s.id === 'table' ? rows : {}), ...events, children: 'inside' } });
    assert.equal(difference, null);
    assert.ok(pages > 3, 'what was done changed the page');
  });
}

/** One construct each, with something to press that shows what it does. */
const SHORT: Record<string, { template: string; members?: string; imports?: string; meta?: string; above?: string; props?: Record<string, unknown> }> = {
  'listeners for one key': {
    template: '<input (keydown.enter)="add(\'enter\')" (keydown.escape)="add(\'escape\'); false" (keyup.a)="add(\'a\')" /><input (keydown.space)="add($event.key)" (keydown.arrowdown)="add(\'down\')" (keydown.shift.enter)="add(\'never\')" /><p>{{ said() }}</p>',
    members: "  protected readonly said = signal('');\n  protected add(what: string) { this.said.update((all) => `${all} ${what}`); }",
  },
  'state, set and update, and a value worked out': {
    template: '<button (click)="n.set(n() + 1)">{{ n() }}</button><button (click)="add()">{{ twice() }}</button>',
    members: '  protected readonly n = signal(1);\n  protected readonly twice = computed(() => this.n() * 2);\n  protected add() { this.n.update((x) => x + 1); this.n.update((x) => x * 2); }',
  },
  'reading a signal right after it was written': {
    template: '<button (click)="go()">{{ said() }}</button>',
    members: "  protected readonly n = signal(1);\n  protected readonly said = signal('');\n  protected go() { this.n.set(this.n() + 1); this.said.set(`${this.n()} ${this.twice()}`); }\n  protected readonly twice = computed(() => this.n() * 2);",
  },
  'a plain field that nobody shows': {
    template: '<button (click)="go()">{{ said() }}</button>',
    members: '  private n = 0;\n  protected readonly said = signal(0);\n  protected go() { this.n += 2; if (this.n > 4) this.said.set(this.n); }',
  },
  'a linked signal starts again when what it follows changes': {
    template: '<button (click)="base.set(base() + 1)">{{ base() }}</button><button (click)="own.set(9)">{{ own() }}</button>',
    members: '  protected readonly base = signal(1);\n  protected readonly own = linkedSignal(() => this.base() * 10);',
  },
  'if, else if, else, and a name for the test': {
    template: '<button (click)="n.set((n() + 1) % 4)">next</button>@if (n() === 1) {<b>one</b>} @else if (n() > 1) {<i>more</i>} @else {<u>none</u>} @if (n() * 2; as d) {<p>{{ d }}</p>}',
    members: '  protected readonly n = signal(0);',
  },
  'spaces around blocks, of which Angular drops the one behind': {
    template: '<button (click)="on.set(!on())">x</button><p>a @if (on()) {<b>b</b>} <i>c</i>&ngsp;@for (x of [1, 2]; track x) {<u>{{ x }}</u>}&ngsp;<i>d</i> @switch (on()) { @case (true) {<b>e</b>} }&ngsp;f</p>',
    members: '  protected readonly on = signal(true);',
  },
  'branches of the same kind, each made anew when its turn comes': {
    template: '<button (click)="on.set(!on())">x</button>@if (on()) {<ui-count label="A" />} @else {<ui-count label="B" />}',
    members: '  protected readonly on = signal(true);',
    meta: 'imports: [Count],',
    above: "@Component({ selector: 'ui-count', host: { style: 'display: contents' }, template: `<button (click)=\"n.set(n() + 1)\">{{ label() }}{{ n() }}</button>` })\nclass Count {\n  readonly label = input.required<string>();\n  protected readonly n = signal(0);\n}",
  },
  'the cases of a switch, each made anew when its turn comes': {
    template: '<button (click)="n.set((n() + 1) % 3)">x</button>@switch (n()) { @case (1) {<input name="email" />} @case (2) {<input name="user" />} @default {<input name="phone" />} }',
    members: '  protected readonly n = signal(0);',
  },
  'a list and an object as the value of an input nobody gives': {
    template: '<button (click)="n.set(n() + 1)">{{ n() }}</button><p>{{ options().length }}{{ size().w }} {{ runs() }}</p><button (click)="picked.set([...picked(), n()])">{{ picked().length }}</button>',
    members: "  readonly options = input<string[]>(['a', 'b']);\n  readonly size = input({ w: 1 });\n  readonly picked = model<number[]>([]);\n  protected readonly n = signal(0);\n  protected readonly runs = signal(0);\n  constructor() {\n    effect(() => {\n      this.options();\n      this.size();\n      this.picked();\n      untracked(() => this.runs.update((r) => r + 1));\n    });\n  }",
  },
  'false and true on attributes that are not on or off': {
    template: `<button (click)="on.set(!on())">x</button><a href="/a" [attr.target]="on() && '_blank'" [attr.rel]="on()" [title]="on()" [attr.data-on]="on()">a</a><b [attr.lang]="false">b</b>`,
    members: '  protected readonly on = signal(false);',
  },
  'a list with its names, and what stands there when it is empty': {
    template: '<button (click)="list.set(list().slice(1))">less</button><button (click)="list.set([\'z\', \'y\', \'x\'])">again</button><ul>@for (x of list(); track x; let i = $index, last = $last) {<li [class.last]="last">{{ i }}/{{ $count }} {{ x }}{{ $first ? \' first\' : \'\' }}{{ $even ? \' even\' : \' odd\' }}</li>} @empty {<li>none</li>}</ul>',
    members: "  protected readonly list = signal(['a', 'b', 'c']);",
  },
  'a switch': {
    template: '<button (click)="n.set((n() + 1) % 4)">next</button>@switch (n()) { @case (1) {<b>one</b>} @case (2) {<i>two</i>} @default {<u>other</u>} }',
    members: '  protected readonly n = signal(0);',
  },
  'classes and styles in every way to write them': {
    template: '<button (click)="on.set(!on())" class="a b" [class]="on() ? \'c d\' : \'e\'" [class.f]="on()" [style.color]="on() ? \'red\' : null" [style.width.px]="on() ? 10 : 20" style="top: 1px">x</button><p [class]="{ g: on(), h: !on() }" [style]="{ left: on() ? \'1px\' : \'2px\' }">y</p>',
    members: '  protected readonly on = signal(false);',
  },
  'attributes and properties': {
    template: '<button (click)="on.set(!on())" [attr.aria-pressed]="on()" [attr.title]="on() ? \'t\' : null" [id]="on() ? \'x\' : \'y\'" title="gone">x</button><b title="{{ on() }} is it">b</b><input type="text" [disabled]="on()" [readonly]="!on()" /><a [href]="on() ? \'/a\' : \'/b\'" [tabIndex]="on() ? 1 : 2">a</a>',
    members: '  protected readonly on = signal(false);',
  },
  'an effect with a cleanup, after the page is drawn': {
    template: '<button (click)="n.set(n() + 1)">{{ n() }}</button><p>{{ log() }}</p>',
    members: "  protected readonly n = signal(0);\n  protected readonly log = signal('');\n  constructor() {\n    afterRenderEffect((onCleanup) => {\n      const n = this.n();\n      untracked(() => {\n        this.log.update((x) => `${x} on${n}`);\n        onCleanup(() => this.log.update((x) => `${x} off${n}`));\n      });\n    });\n  }",
  },
  'an effect, and one that runs once': {
    template: '<button (click)="n.set(n() + 1)">{{ n() }}</button><p #p>{{ log() }}</p>',
    members: "  protected readonly n = signal(0);\n  protected readonly log = signal('');\n  private readonly p = viewChild<ElementRef<HTMLElement>>('p');\n  constructor() {\n    effect(() => {\n      const n = this.n();\n      untracked(() => this.log.set(`seen ${n}`));\n    });\n    afterNextRender(() => {\n      this.p()!.nativeElement.title = 'once';\n    });\n  }",
  },
  'a timer that stops when the component goes': {
    template: '<button (click)="n.set(n() + 1)">{{ n() }}</button>',
    members: '  protected readonly n = signal(0);\n  private timer?: number;\n  constructor() {\n    afterNextRender(() => {\n      this.timer = window.setInterval(() => this.n.update((x) => x + 1), 730);\n    });\n    inject(DestroyRef).onDestroy(() => clearInterval(this.timer));\n  }',
  },
  'a part with an input, an output and content': {
    template: '<ui-chip [label]="n() > 1 ? \'many\' : \'few\'" (picked)="n.set(n() + $event)">text {{ n() }}</ui-chip><ui-chip label="b" />',
    members: '  protected readonly n = signal(0);',
    meta: 'imports: [Chip],',
    above: "@Component({ selector: 'ui-chip', host: { style: 'display: contents' }, template: `<button (click)=\"picked.emit(2)\">{{ label() }}: <ng-content>nothing</ng-content></button>` })\nclass Chip {\n  readonly label = input.required<string>();\n  readonly picked = output<number>();\n}",
  },
  'a component that is a real element': {
    template: '<button (click)="on.set(!on())">x</button><ui-row [on]="on()" class="mine">in</ui-row>',
    members: '  protected readonly on = signal(false);',
    meta: 'imports: [Row],',
    above: "@Component({ selector: 'ui-row', host: { class: 'row', role: 'row', '[class.on]': 'on()', '[attr.aria-selected]': 'on()' }, template: `<b><ng-content /></b>` })\nclass Row {\n  readonly on = input(false);\n}",
  },
  'a listener that gives false keeps the browser from doing its own': {
    template: '<div (keydown)="said.set(said() + ($event.defaultPrevented ? \'P\' : \'-\'))"><input (keydown)="$event.key === \'Enter\' && go()" /><input (keydown)="go()" /><input (keydown)="go(); false" /></div><p>{{ said() }} {{ n() }}</p>',
    members: "  protected readonly said = signal('');\n  protected readonly n = signal(0);\n  protected go() { this.n.update((x) => x + 1); }",
  },
  'a field whose text is kept': {
    template: '<input [value]="text()" (input)="text.set($any($event.target).value)" /><button (click)="text.set(\'\')">clear</button><p>{{ text() }}</p>',
    members: "  protected readonly text = signal('a');",
  },
  'a two way binding to a part, and a model of its own': {
    template: '<ui-field [(now)]="text" /><p>{{ text() }}</p>',
    members: "  protected readonly text = signal('a');",
    meta: 'imports: [Field],',
    above: "@Component({ selector: 'ui-field', host: { style: 'display: contents' }, template: `<button (click)=\"now.set(now() + 'b')\">{{ now() }}</button>` })\nclass Field {\n  readonly now = model('');\n}",
  },
  'outputs and models of the component itself': {
    template: '<button (click)="open.set(!open())">{{ open() }}</button><button (click)="closed.emit(3)">close</button>',
    members: '  readonly open = model(false);\n  readonly closed = output<number>();',
    props: { onOpenChange: CALLED, onClosed: CALLED },
  },
  'a context, given by one part and taken by others, and by one with nobody around it': {
    template: '<div uiTabs [start]="\'a\'"><button uiTab [id]="\'a\'">A</button><button uiTab [id]="\'b\'">B</button></div><button uiTab [id]="\'none\'">C</button>',
    imports: "import type { Signal } from '@angular/core';",
    meta: 'imports: [Tabs, Tab],',
    above: `type Ctx = { open: string; setOpen: (id: string) => void };
const TabsContext = new InjectionToken<Signal<Ctx>>('TabsContext', { providedIn: 'root', factory: () => signal<Ctx>({ open: 'none', setOpen: () => {} }).asReadonly() });
@Component({ selector: 'div[uiTabs]', providers: [{ provide: TabsContext, useFactory: () => inject(Tabs).context }], host: { class: 'tabs' }, template: '<ng-content />' })
class Tabs {
  readonly start = input.required<string>();
  protected readonly open = linkedSignal(() => untracked(() => this.start()));
  readonly context = computed(() => ({ open: this.open(), setOpen: (id: string) => this.open.set(id) }));
}
@Component({ selector: 'button[uiTab]', host: { '[attr.aria-pressed]': 'ctx().open === id()', '(click)': 'ctx().setOpen(id())' }, template: '<ng-content />' })
class Tab {
  readonly id = input.required<string>();
  protected readonly ctx = inject(TabsContext);
}`,
  },
  'markup handed to a component, which shows it with values': {
    template: '<button (click)="n.set(n() + 1)">{{ n() }}</button><ng-template #row let-x="item" let-i="i"><b>{{ i }} {{ x }} {{ n() }}</b></ng-template><ui-list [items]="[\'p\', \'q\']" [render]="row" />',
    members: '  protected readonly n = signal(0);',
    imports: "import { NgTemplateOutlet } from '@angular/common';\nimport type { TemplateRef } from '@angular/core';",
    meta: 'imports: [List],',
    above: `@Component({ selector: 'ui-list', host: { style: 'display: contents' }, imports: [NgTemplateOutlet], template: '<ul>@for (x of items(); track x; let i = $index) {<li><ng-container *ngTemplateOutlet="render(); context: { item: x, i }" /></li>}</ul>' })
class List {
  readonly items = input.required<string[]>();
  readonly render = input.required<TemplateRef<{ item: string; i: number }>>();
}`,
  },
  'a constant of the template': {
    template: '<button (click)="n.set(n() + 1)">x</button>@let d = n() * 2;<p>{{ d }}</p>@if (d > 2) { @let e = d + 1; <b>{{ e }} {{ d }}</b> }',
    members: '  protected readonly n = signal(0);',
  },
  'values shown as Angular shows them': {
    template: '<button (click)="on.set(!on())">x</button><p>{{ on() }} {{ null }} {{ undefined }} {{ 0 }} {{ [1, 2] }} {{ on() ? 1 : \'\' }}</p>',
    members: '  protected readonly on = signal(false);',
  },
};

for (const [what, s] of Object.entries(SHORT)) {
  test(`${what}: the same as in Angular`, { skip: NO_PAGE }, async () => {
    const { difference, pages } = await compare({ files: { 'main.ts': component(s.template, s.members, s) }, props: s.props ?? {}, actions: 14 });
    assert.equal(difference, null);
    assert.ok(pages > 1 || s.props, 'what was done changed the page');
  });
}

// the comparison has to see a wrong reading: each of these is one small mistake a reader of Angular could make
const COUNTER = component(
  '<button [attr.aria-label]="label()" (click)="add()">{{ double() }}</button><button (click)="open.set(!open())">more</button>@if (open()) {<ul>@for (x of tags(); track x; let i = $index) {<li>{{ i * count() }}{{ x }}</li>}</ul>} @else {<p>closed</p>}',
  "  readonly label = input('add');\n  readonly counted = output<number>();\n  protected readonly count = signal(0);\n  protected readonly open = signal(false);\n  protected readonly tags = signal<string[]>([]);\n  protected readonly double = computed(() => this.count() * 2);\n  protected add() {\n    this.count.update((x) => x + 1);\n    this.count.update((x) => x + 1);\n    this.tags.update((all) => [...all, `t${this.count()}`]);\n    this.counted.emit(this.count());\n  }",
);
const all = (unit: FormUnit, change: (node: t.Node) => void): void => {
  const seen = new Set<object>();
  const go = (x: unknown): void => {
    if (!x || typeof x !== 'object' || seen.has(x)) return;
    seen.add(x);
    if (typeof (x as t.Node).type === 'string') change(x as t.Node);
    for (const v of Object.values(x)) go(v);
  };
  go(unit);
};
const WRONG: Record<string, (unit: FormUnit) => void> = {
  'one step of a handler forgotten': (u) => all(u, (n) => void (t.isBlockStatement(n) && n.body.length > 3 && n.body.splice(1, 1))),
  'a number of another size': (u) => all(u, (n) => void (t.isNumericLiteral(n) && n.value === 2 && (n.value = 3))),
  'a prop with another default': (u) => all(u, (n) => void (t.isStringLiteral(n) && n.value === 'add' && (n.value = 'more'))),
  'the wrong state asked': (u) => all(u, (n) => void (t.isIdentifier(n, { name: 'open' }) && (n.name = 'count'))),
};
test('without a mistake there is nothing to see', { skip: NO_PAGE }, async () => assert.equal((await compare({ files: { 'main.ts': COUNTER }, props: { onCounted: CALLED } })).difference, null));
for (const [what, change] of Object.entries(WRONG)) {
  test(`the comparison sees ${what}`, { skip: NO_PAGE }, async () => {
    assert.notEqual((await compare({ files: { 'main.ts': COUNTER }, props: { onCounted: CALLED } }, change)).difference, null);
  });
}

test('a listener for one key asks for what is held as Angular does', () => {
  const code = (listener: string): string => {
    const unit = unitsOf({ 'main.ts': component(`<input (${listener})="n.set(1)" />`, '  protected readonly n = signal(0);') }).get('main.ts')!;
    const { view } = unit.components[0]!;
    assert.ok(view.kind === 'element');
    return generate(view.events[0]!.handler, { compact: true }).code;
  };
  assert.match(code('keydown.control.shift.k'), /event\.key\.toLowerCase\(\)==="k"&&!event\.altKey&&event\.ctrlKey&&!event\.metaKey&&event\.shiftKey/);
  assert.match(code('keydown.esc'), /event\.key==="Escape"&&!event\.altKey&&!event\.ctrlKey&&!event\.metaKey&&!event\.shiftKey/);
  assert.match(code('keyup.shift'), /event\.key==="Shift"&&!event\.altKey&&!event\.ctrlKey&&!event\.metaKey\)/);
});
