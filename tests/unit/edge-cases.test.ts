/**
 * Real-world React edge cases, each compiled to Vue, Svelte and Angular. One test per case per target
 * ("<case>: <target>") so the pass/fail matrix reads straight from the test output.
 *
 * Every case asserts (1) the target is clean (or carries exactly the documented diagnostic when a diagnostic IS the right
 * behaviour), validated, and has no `type-error`; (2) the idiomatic construct is in the emitted text (a regex on the
 * meaningful token, never on whitespace or generated names; an array inside `has` means "any one of these is right");
 * (3) the React leftover is not.
 *
 * EDGE_OUT=<dir> writes the emitted files and the failure message of every failing test to <dir>/<case>.<target>.txt.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import type { Severity, Target, TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const TARGETS: Target[] = ['vue', 'svelte', 'angular'];

interface Check {
  /** every entry must match somewhere in the emitted text; an array entry is satisfied by any one of its regexes */
  has?: (RegExp | RegExp[])[];
  /** none may match */
  not?: RegExp[];
}

interface Expected {
  message: RegExp;
  code?: string;
  severity?: Severity[];
  /** the diagnostic carries a line, or its message names the element */
  located?: boolean;
}

interface Case {
  name: string;
  source: string;
  /** further files next to Entry.tsx */
  files?: Record<string, string>;
  all?: Check;
  per?: Partial<Record<Target, Check>>;
  /** the right behaviour includes this diagnostic (so the target need not be `clean`) */
  diag?: Expected;
  /** for a target: a precise diagnostic is an accepted answer instead of converting */
  alt?: Partial<Record<Target, Expected>>;
  /**
   * at least this many components: emitted component files on Vue and Svelte, `@Component` classes on Angular (which
   * writes every component of one source file into one .ts file)
   */
  minComponents?: number;
}

/** what React leaves behind that no target may emit */
// (what a tag known only when the app runs is given keeps React's names: Angular's `[drawnProps]` takes them for an element and for a component)
const REACT_LEFTOVER: RegExp[] = [/\bclassName\b(?!: 'box' \}")/, /\bhtmlFor\b/, /\bReact\./, /from\s+['"]react['"]/, /from\s+['"]react-dom['"]/];

const cache = new Map<string, Promise<Map<Target, TargetResult>>>();

function compiled(c: Case): Promise<Map<Target, TargetResult>> {
  let p = cache.get(c.name);
  if (!p) {
    p = (async () => {
      const proj = tempProject({ 'Entry.tsx': c.source, ...c.files });
      try {
        const r = await compile(proj.file('Entry.tsx'), { targets: TARGETS });
        return new Map(r.targets.map((x) => [x.target, x]));
      } finally {
        proj.remove();
      }
    })();
    cache.set(c.name, p);
  }
  return p;
}

function dump(c: Case, target: Target, result: TargetResult | undefined, message: string): void {
  const dir = process.env['EDGE_OUT'];
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const parts = [`FAIL ${c.name}: ${target}`, `reason: ${message}`, `status: ${result?.status} validated: ${result?.validated}`];
  for (const d of result?.diagnostics ?? []) parts.push(`diagnostic ${d.severity} ${d.code}${d.line ? ` line ${d.line}` : ''}: ${d.message}`);
  for (const f of result?.files ?? []) parts.push(`\n===== ${f.path} (${f.kind}) =====\n${f.contents}`);
  writeFileSync(join(dir, `${c.name}.${target}.txt`), parts.join('\n'));
}

function matchesDiag(r: TargetResult, e: Expected): boolean {
  return r.diagnostics.some((d) => e.message.test(d.message) && (!e.code || d.code === e.code) && (!e.severity || e.severity.includes(d.severity)) && (!e.located || d.line !== undefined || /bdivb|<div|rich/i.test(d.message)));
}

function runChecks(c: Case, target: Target, r: TargetResult | undefined): void {
  assert.ok(r, `${target} compiled`);
  const alt = c.alt?.[target];
  const diags = r.diagnostics.map((d) => `${d.severity} ${d.code}: ${d.message}`).join(' | ');
  assert.ok(!r.diagnostics.some((d) => d.code === 'type-error'), `type-error: ${diags}`);
  if (alt && matchesDiag(r, alt)) return; // the precise diagnostic is the accepted answer
  assert.ok(r.validated, `not validated (status ${r.status}): ${diags}`);
  if (c.diag) {
    assert.ok(matchesDiag(r, c.diag), `missing the expected diagnostic ${c.diag.message}: ${diags || 'no diagnostics'}`);
    assert.ok(r.status !== 'unsupported', `status unsupported: ${diags}`);
  } else {
    const loud = r.diagnostics.filter((d) => d.severity !== 'info');
    assert.deepEqual(loud.map((d) => d.code), [], `status ${r.status}: ${diags}`);
    assert.equal(r.status, 'clean', diags);
  }
  assertAllCompile(target, r.files);
  const text = r.files.filter((f) => f.kind !== 'report').map((f) => f.contents).join('\n');
  const has = [...(c.all?.has ?? []), ...(c.per?.[target]?.has ?? [])];
  for (const h of has) {
    const options = Array.isArray(h) ? h : [h];
    assert.ok(options.some((re) => re.test(text)), `missing ${options.map(String).join(' or ')}`);
  }
  // (Angular's directives take React's props by React's names)
  const own = r.files.filter((f) => f.kind !== 'report' && !f.path.endsWith('.directive.ts')).map((f) => f.contents).join('\n');
  for (const re of [...REACT_LEFTOVER, ...(c.all?.not ?? []), ...(c.per?.[target]?.not ?? [])]) {
    const m = re.exec(own);
    assert.ok(!m, `React leftover or wrong token emitted: ${m?.[0]} (${String(re)})`);
  }
  if (c.minComponents && target === 'angular') {
    const classes = text.match(/@Component\(/g)?.length ?? 0;
    assert.ok(classes >= c.minComponents, `fewer than ${c.minComponents} component classes: ${classes}`);
  } else if (c.minComponents) assert.ok(r.files.filter((f) => f.kind === 'component').length >= c.minComponents, `fewer than ${c.minComponents} component files: ${r.files.map((f) => f.path).join(', ')}`);
}

function define(c: Case): void {
  for (const target of TARGETS) {
    test(`${c.name}: ${target}`, async () => {
      const out = await compiled(c);
      const r = out.get(target);
      try {
        runChecks(c, target, r);
      } catch (e) {
        dump(c, target, r, e instanceof Error ? e.message.split('\n')[0] ?? '' : String(e));
        throw e;
      }
    });
  }
}

const LABEL: Record<'vue' | 'svelte' | 'angular', RegExp> = { vue: /\{\{\s*label\s*\}\}/, svelte: /\{label\}/, angular: /\{\{\s*label\(\)\s*\}\}/ };
const labelPer = (): Partial<Record<Target, Check>> => ({ vue: { has: [LABEL.vue] }, svelte: { has: [LABEL.svelte] }, angular: { has: [LABEL.angular] } });

// ---------------------------------------------------------------------------------------------------------------------
// memo

define({
  name: 'memo-function',
  source: `
import { memo } from 'react';
export default memo(function Chip({ label }: { label: string }) {
  return <span className="chip">{label}</span>;
});
`,
  all: { has: [/class="chip"/], not: [/\bmemo\b/] },
  per: labelPer(),
});

define({
  name: 'memo-react-dot',
  source: `
import React from 'react';
function Chip({ label }: { label: string }) {
  return <span className="chip">{label}</span>;
}
export default React.memo(Chip);
`,
  all: { has: [/class="chip"/], not: [/\bmemo\b/] },
  per: labelPer(),
});

define({
  name: 'memo-comparator',
  source: `
import { memo } from 'react';
function Chip({ label, tick }: { label: string; tick: number }) {
  return <span className="chip" data-tick={tick}>{label}</span>;
}
export default memo(Chip, (a, b) => a.label === b.label);
`,
  diag: { message: /compar|areEqual|propsAreEqual/i, severity: ['info', 'warning'] },
  all: { has: [/class="chip"/], not: [/\bmemo\b/] },
  per: labelPer(),
});

define({
  name: 'memo-forwardref',
  source: `
import React from 'react';
export default React.memo(
  React.forwardRef<HTMLButtonElement, { label: string }>(function Btn({ label }, ref) {
    return <button ref={ref} type="button" className="btn">{label}</button>;
  }),
);
`,
  all: { has: [/class="btn"/], not: [/\bmemo\b/, /forwardRef/] },
  per: labelPer(),
});

// ---------------------------------------------------------------------------------------------------------------------
// compound components

const PARTS = `
import type { ReactNode } from 'react';
function CardRoot({ children }: { children?: ReactNode }) {
  return <div className="card">{children}</div>;
}
function Header({ children }: { children?: ReactNode }) {
  return <div className="card-head">{children}</div>;
}
function Body({ children }: { children?: ReactNode }) {
  return <div className="card-body">{children}</div>;
}
`;
const COMPOUND_CHECK: Check = {
  has: [/Title/, /Content text/, [/<(Card)?Header\b/, /<[a-z0-9]+-(card-)?header\b/], [/<(Card)?Body\b/, /<[a-z0-9]+-(card-)?body\b/], /card-head/, /card-body/],
  not: [/Object\.assign/, /\bCard\.(Header|Body)\b/],
};

define({
  name: 'compound-object-assign',
  source: `${PARTS}
const Card = Object.assign(CardRoot, { Header, Body });
export default function Demo() {
  return (
    <Card>
      <Card.Header>Title</Card.Header>
      <Card.Body>Content text</Card.Body>
    </Card>
  );
}
`,
  all: COMPOUND_CHECK,
  minComponents: 3,
});

define({
  name: 'compound-assignment',
  source: `${PARTS}
const Card = CardRoot as typeof CardRoot & { Header: typeof Header; Body: typeof Body };
Card.Header = Header;
Card.Body = Body;
export default function Demo() {
  return (
    <Card>
      <Card.Header>Title</Card.Header>
      <Card.Body>Content text</Card.Body>
    </Card>
  );
}
`,
  all: COMPOUND_CHECK,
  minComponents: 3,
});

// ---------------------------------------------------------------------------------------------------------------------
// portals. Svelte asserted: an action/attachment or `mount` with a target puts the content under the container, and the
// destroy path removes it. Angular asserted: the nodes are appended to the container and removed in a destroy hook.

const SVELTE_PORTAL: (RegExp | RegExp[])[] = [[/\buse:\w+/, /\{@attach\b/, /\bmount\(/], [/\.remove\(\)|removeChild|unmount\(/]];
const ANGULAR_PORTAL: (RegExp | RegExp[])[] = [[/\.appendChild\(|\.append\(|\.prepend\(/], [/ngOnDestroy|DestroyRef|onDestroy|onCleanup/], [/\.remove\(\)|removeChild/]];

define({
  name: 'portal-body',
  source: `
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
export default function Pop({ children }: { children?: ReactNode }) {
  return <section className="host">{createPortal(<aside className="pop">{children}</aside>, document.body)}</section>;
}
`,
  all: { has: [/class="pop"/], not: [/createPortal/] },
  per: {
    vue: { has: [/<Teleport\b[^>]*\bto="body"/i] },
    svelte: { has: [...SVELTE_PORTAL, /document\.body/] },
    angular: { has: [...ANGULAR_PORTAL, /document\.body|\bbody\b/] },
  },
});

define({
  name: 'portal-container',
  source: `
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
export default function Tip({ container, children }: { container: HTMLElement; children?: ReactNode }) {
  return <span className="host">{createPortal(<div className="tip">{children}</div>, container)}</span>;
}
`,
  all: { has: [/class="tip"/], not: [/createPortal/] },
  per: {
    vue: { has: [/<Teleport\b[^>]*:to="container"/i] },
    svelte: { has: [...SVELTE_PORTAL, /container/] },
    angular: { has: [...ANGULAR_PORTAL, /container/] },
  },
});

// ---------------------------------------------------------------------------------------------------------------------
// dynamic tag. Angular draws it with a directive of the output's own.

define({
  name: 'dynamic-tag-intrinsic',
  source: `
import type { ReactNode } from 'react';
export default function Box({ as, children }: { as?: keyof JSX.IntrinsicElements; children?: ReactNode }) {
  const Tag = as || 'div';
  return <Tag className="box">{children}</Tag>;
}
`,
  all: { not: [/<Tag\b/] },
  per: {
    vue: { has: [/class="box"/, /<component\b[^>]*:is=/] },
    svelte: { has: [/class="box"/, /<svelte:element\b[^>]*\bthis=\{/] },
    angular: { has: [/<ng-template \[drawn\]="(?:this\.)?\w+\(\)" \[drawnProps\]="\{ className: 'box' \}"><ng-content \/><\/ng-template>/] },
  },
});

define({
  name: 'dynamic-tag-elementtype',
  source: `
import type { ElementType, ReactNode } from 'react';
export default function Box({ as: Tag = 'div', children }: { as?: ElementType; children?: ReactNode }) {
  return <Tag className="box">{children}</Tag>;
}
`,
  all: { not: [/<Tag\b[^>]*>\s*(\{\{|<slot)/] },
  per: {
    vue: { has: [/class="box"/, /<component\b[^>]*:is="(as|Tag)"/], not: [/<Tag\b/] },
    // UNSURE: an ElementType is a tag name or a component; either `<svelte:element>` or `<Tag>` (component form) is accepted
    svelte: { has: [/class="box"/, [/<svelte:element\b[^>]*\bthis=\{/, /<Tag\b/]] },
    angular: { has: [/<ng-template \[drawn\]="(?:this\.)?\w+\(\)" \[drawnProps\]="\{ className: 'box' \}"><ng-content \/><\/ng-template>/] },
  },
});

// ---------------------------------------------------------------------------------------------------------------------
// falsy rendering. React renders the number 0 for `{0 && x}`: asserted by the emitted text rendering the number itself
// (`{{ count }}`, `{count}`, `{{ count() }}`) or testing it against 0, next to the conditional.

define({
  name: 'falsy-number',
  source: `
function Badge() {
  return <b className="badge">new</b>;
}
export default function Counter({ count }: { count: number }) {
  return <div className="row">{count && <Badge />}</div>;
}
`,
  all: { has: [/class="badge"/] },
  per: {
    vue: { has: [[/\{\{\s*count\s*\}\}/, /\bcount\s*===\s*0/]] },
    svelte: { has: [[/\{count\}/, /\bcount\s*===\s*0/]] },
    angular: { has: [[/\{\{\s*count\(\)\s*\}\}/, /\bcount\(\)\s*===\s*0/]] },
  },
});

define({
  name: 'falsy-length',
  source: `
export default function Items({ items }: { items: string[] }) {
  return <div className="row">{items.length && <ul className="list">{items.map((i) => <li key={i}>{i}</li>)}</ul>}</div>;
}
`,
  all: { has: [/class="list"/] },
  per: {
    vue: { has: [[/\{\{\s*items\.length\s*\}\}/, /\bitems\.length\s*===\s*0/]] },
    svelte: { has: [[/\{items\.length\}/, /\bitems\.length\s*===\s*0/]] },
    angular: { has: [[/\{\{\s*items\(\)\.length\s*\}\}/, /\bitems\(\)\.length\s*===\s*0/]] },
  },
});

define({
  name: 'falsy-string',
  source: `
export default function Tagged({ label }: { label: string }) {
  return <div className="row">{label && <span className="tag">{label}</span>}</div>;
}
`,
  all: { has: [/class="tag"/] },
  per: {
    vue: { has: [/v-if="label"/] },
    svelte: { has: [/\{#if label\}/] },
    angular: { has: [/@if \(label\(\)\)/] },
  },
});

define({
  name: 'falsy-boolean',
  source: `
function Mark() {
  return <i className="mark" />;
}
export default function Flagged({ flag }: { flag: boolean }) {
  return <div className="row">{flag && <Mark />}</div>;
}
`,
  all: { has: [/class="mark"/] },
  per: {
    vue: { has: [/v-if="flag"/], not: [/\{\{\s*flag\s*\}\}/] },
    svelte: { has: [/\{#if flag\}/], not: [/\{flag\}/] },
    angular: { has: [/@if \(flag\(\)\)/], not: [/\{\{\s*flag\(\)\s*\}\}/] },
  },
});

// ---------------------------------------------------------------------------------------------------------------------
// SVG attribute names

define({
  name: 'svg-attributes',
  source: `
export default function Art() {
  return (
    <svg viewBox="0 0 24 24" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" x2="24">
          <stop offset="0" stopColor="#f00" />
          <stop offset="1" stopColor="#00f" />
        </linearGradient>
        <filter id="f"><feGaussianBlur stdDeviation="2" /></filter>
        <clipPath id="c"><rect width="10" height="10" /></clipPath>
      </defs>
      <path d="M0 0h10" strokeWidth="2" strokeLinecap="round" fillRule="evenodd" clipPath="url(#c)" stroke="url(#g)" filter="url(#f)" />
      <use xlinkHref="#c" />
    </svg>
  );
}
`,
  all: {
    has: [/viewBox=/, /preserveAspectRatio=/, /gradientUnits=/, /stdDeviation=/, /stroke-width=/, /stroke-linecap=/, /fill-rule=/, /clip-path=/, /stop-color=/, [/xlink:href=/, /\bhref=/], /<clipPath\b/, /<linearGradient\b/, /<feGaussianBlur\b/],
    not: [/strokeWidth/, /strokeLinecap/, /fillRule/, /\bclipPath=/, /stopColor/, /xlinkHref/, /viewbox=/, /preserveaspectratio=/, /gradientunits=/, /stddeviation=/],
  },
});

// ---------------------------------------------------------------------------------------------------------------------
// form controls. Controlled asserts the binding form (a `:value`/`v-model`, `value=`/`bind:value`, `[value]`/ngModel); the
// React guarantee that the DOM value follows state even when the handler ignores the event is NOT asserted (the targets
// differ). Uncontrolled asserts the initial value as a static attribute and no binding at all.

/** A select or textarea that goes on following a value (its helper for the starting one has words of the kind in it). */
const BOUND_FIELD = /<(?:select|textarea)\b[^>]*(?:v-model|\s:value=|bind:value|ngModel|\[value\]=)/;
const NO_BINDING: RegExp[] = [/v-model/, /:value=/, /:checked=/, /bind:value/, /bind:checked/, /bind:group/, /ngModel/, /\[value\]/, /\[checked\]/, /defaultValue/, /defaultChecked/];

define({
  name: 'input-controlled',
  source: `
import { useState } from 'react';
export default function Field() {
  const [v, setV] = useState('');
  return <input type="text" value={v} onChange={(e) => setV(e.target.value)} />;
}
`,
  all: { not: [/onChange/, /defaultValue/] },
  per: {
    vue: { has: [[/v-model="v"/, /:value="v"/]] },
    svelte: { has: [[/bind:value=\{v\}/, /\bvalue=\{v\}/]] },
    angular: { has: [[/\[value\]="v\(\)"/, /\[\(?ngModel\)?\]="v/]] },
  },
});

define({
  name: 'input-controlled-ignored-handler',
  source: `
export default function Pinned({ v }: { v: string }) {
  return <input type="text" value={v} onChange={() => {}} />;
}
`,
  // one-way: the typed text is not written back into the prop (a two-way bind on a prop would be wrong)
  all: { not: [/onChange/, /defaultValue/, /v-model/, /bind:value/, /\[\(ngModel\)\]/] },
  per: {
    vue: { has: [/:value="v"/] },
    svelte: { has: [/\bvalue=\{v\}/] },
    angular: { has: [[/\[value\]="v\(\)"/, /\[ngModel\]="v\(\)"/]] },
  },
});

define({
  name: 'input-uncontrolled',
  source: `
export default function Field() {
  return <input type="text" defaultValue="hi" />;
}
`,
  all: { has: [/\bvalue="hi"/], not: NO_BINDING },
});

define({
  name: 'textarea-controlled',
  source: `
import { useState } from 'react';
export default function Note() {
  const [v, setV] = useState('');
  return <textarea value={v} onChange={(e) => setV(e.target.value)} />;
}
`,
  all: { not: [/onChange/, /defaultValue/] },
  per: {
    vue: { has: [[/v-model="v"/, /:value="v"/]] },
    svelte: { has: [[/bind:value=\{v\}/, /\bvalue=\{v\}/]] },
    angular: { has: [[/\[value\]="v\(\)"/, /\[\(?ngModel\)?\]="v/]] },
  },
});

define({
  name: 'textarea-uncontrolled',
  source: `
export default function Note() {
  return <textarea defaultValue="draft" />;
}
`,
  // a property of the element, never an attribute, which would show nothing
  all: { not: [BOUND_FIELD] },
  per: {
    vue: { has: [/v-default-value="'draft'"/] },
    svelte: { has: [/\bvalue="draft"/] },
    angular: { has: [/\[defaultValue\]="'draft'"/] },
  },
});

const OPTIONS = `<option value="a">A</option><option value="b">B</option>`;

define({
  name: 'select-controlled',
  source: `
import { useState } from 'react';
export default function Pick() {
  const [v, setV] = useState('a');
  return <select value={v} onChange={(e) => setV(e.target.value)}>${OPTIONS}</select>;
}
`,
  all: { has: [/<option\b/], not: [/onChange/, /defaultValue/] },
  per: {
    vue: { has: [[/v-model="v"/, /:value="v"/]] },
    svelte: { has: [[/bind:value=\{v\}/, /\bvalue=\{v\}/]] },
    angular: { has: [[/\[value\]="v\(\)"/, /\[\(?ngModel\)?\]="v/]] },
  },
});

define({
  name: 'select-uncontrolled',
  source: `
export default function Pick() {
  return <select defaultValue="b">${OPTIONS}</select>;
}
`,
  all: { has: [/<option\b/, [/<select\b[^>]*\bvalue="b"/, /<select\b[^>]*v-default-value="'b'"/, /<select\b[^>]*\[defaultValue\]="'b'"/, /<option\b[^>]*\bvalue="b"[^>]*\bselected\b/, /<option\b[^>]*\bselected\b[^>]*\bvalue="b"/]], not: [BOUND_FIELD] },
});

define({
  name: 'checkbox-controlled',
  source: `
import { useState } from 'react';
export default function Toggle() {
  const [on, setOn] = useState(false);
  return <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />;
}
`,
  all: { not: [/onChange/, /defaultChecked/] },
  per: {
    vue: { has: [[/v-model="on"/, /:checked="on"/]] },
    svelte: { has: [[/bind:checked=\{on\}/, /\bchecked=\{on\}/]] },
    angular: { has: [[/\[checked\]="on\(\)"/, /\[\(?ngModel\)?\]="on/]] },
  },
});

define({
  name: 'checkbox-uncontrolled',
  source: `
export default function Toggle() {
  return <input type="checkbox" defaultChecked />;
}
`,
  all: { has: [/\bchecked\b/], not: NO_BINDING },
});

define({
  name: 'radio-controlled',
  source: `
import { useState } from 'react';
export default function Group() {
  const [sel, setSel] = useState('a');
  return (
    <div role="radiogroup">
      {['a', 'b'].map((o) => (
        <input key={o} type="radio" name="g" value={o} checked={sel === o} onChange={() => setSel(o)} />
      ))}
    </div>
  );
}
`,
  all: { not: [/onChange/, /defaultChecked/] },
  per: {
    vue: { has: [[/:checked="sel === \w+"/, /v-model="sel"/]] },
    svelte: { has: [[/\bchecked=\{sel === \w+\}/, /bind:group=\{sel\}/]] },
    angular: { has: [[/\[checked\]="sel\(\) === \w+"/, /\[\(?ngModel\)?\]="sel/]] },
  },
});

define({
  name: 'radio-uncontrolled',
  source: `
export default function Group() {
  return (
    <div role="radiogroup">
      <input type="radio" name="g" value="a" defaultChecked />
      <input type="radio" name="g" value="b" />
    </div>
  );
}
`,
  all: { has: [/\bchecked\b/, /name="g"/], not: NO_BINDING },
});

// ---------------------------------------------------------------------------------------------------------------------
// attribute names

define({
  name: 'attribute-names',
  source: `
export default function Form({ busy }: { busy: boolean }) {
  return (
    <form className="f">
      <label htmlFor="n" className="l">Name</label>
      <input id="n" tabIndex={0} readOnly autoFocus maxLength={10} aria-label="Name" data-test="x" />
      <table><tbody><tr><td colSpan={2} rowSpan={3}>cell</td></tr></tbody></table>
      <button type="submit" disabled={busy}>Send</button>
    </form>
  );
}
`,
  all: {
    has: [/\bfor="n"/, /class="l"/, /tabindex\]?=["{]0/, /\breadonly\b/, /\bautofocus\b/, /maxlength\]?=["{]10/, /colspan\]?=["{]2/, /rowspan\]?=["{]3/, /aria-label="Name"/, /data-test="x"/],
    not: [/tabIndex/, /readOnly/, /autoFocus/, /maxLength/, /colSpan/, /rowSpan/],
  },
  per: {
    // a boolean attribute bound to `false` is not rendered
    vue: { has: [/:disabled="busy"/] },
    svelte: { has: [/\bdisabled=\{busy\}/] },
    angular: { has: [[/\[disabled\]="busy\(\)"/, /\[attr\.disabled\]="busy\(\) \? '' : null"/]] },
  },
});

// ---------------------------------------------------------------------------------------------------------------------
// dangerouslySetInnerHTML: the construct and a warning that names the risk and where

define({
  name: 'inner-html',
  source: `
export default function Rich({ html }: { html: string }) {
  return <div className="rich" dangerouslySetInnerHTML={{ __html: html }} />;
}
`,
  diag: { message: /XSS|sanitiz|untrusted|injection/i, severity: ['warning'] },
  all: { has: [/class="rich"/], not: [/dangerouslySetInnerHTML/, /__html/] },
  per: {
    vue: { has: [/v-html="html"/] },
    svelte: { has: [/\{@html html\}/] },
    angular: { has: [/\[innerHTML\]="html\(\)"/] },
  },
});

// ---------------------------------------------------------------------------------------------------------------------
// the rest

define({
  name: 'inner-html-located',
  source: `
export default function Rich({ html }: { html: string }) {
  return <div className="rich" dangerouslySetInnerHTML={{ __html: html }} />;
}
`,
  diag: { message: /XSS|sanitiz|untrusted|injection/i, severity: ['warning'], located: true },
});

define({
  name: 'fragment-key',
  source: `
import { Fragment } from 'react';
export default function Terms({ items }: { items: { id: string; t: string; d: string }[] }) {
  return (
    <dl className="terms">
      {items.map((i) => (
        <Fragment key={i.id}>
          <dt>{i.t}</dt>
          <dd>{i.d}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
`,
  all: { not: [/Fragment/] },
  per: {
    vue: { has: [/<template\b[^>]*v-for="\w+ in items"[^>]*:key="\w+\.id"/, /<dt>/, /<dd>/] },
    svelte: { has: [/\{#each items as \w+ \(\w+\.id\)\}/, /<dt>/, /<dd>/] },
    angular: { has: [/@for \(\w+ of items\(\); track \w+\.id\)/, /<dt>/, /<dd>/] },
  },
});

define({
  name: 'style-units',
  source: `
export default function Box({ size, n }: { size: number; n: number }) {
  return <div style={{ width: 10, height: size, opacity: 0.5, zIndex: 3, lineHeight: 1.5, flex: 1, fontSize: 14, marginTop: n }} />;
}
`,
  all: {
    has: [
      /\bwidth(?::\s*|=)['"]?10px/,
      /\bfont-?[sS]ize(?::\s*|=)['"]?14px/,
      /\bopacity(?::\s*|=)['"]?0\.5(?!\d|px)/,
      /\bz-?[iI]ndex(?::\s*|=)['"]?3(?!\d|px)/,
      /\bline-?[hH]eight(?::\s*|=)['"]?1\.5(?!\d|px)/,
      /\bflex(?::\s*|=)['"]?1(?!\d|px)/,
      // a dynamic length gets its unit: `height: size + 'px'`, `${size}px`, `[style.height.px]="size()"`, `toPx(size)`
      [/\bheight\b[^\n]{0,24}\bsize\b[^\n]{0,16}px/, /height\.px\]="size/, /\btoPx\(size\b/],
      [/\bmargin-?[tT]op\b[^\n]{0,24}\bn\b[^\n]{0,16}px/, /margin-top\.px\]="n/, /\btoPx\(n\b/],
    ],
    not: [/opacity(?::\s*|=)['"]?0\.5px/, /z-?[iI]ndex(?::\s*|=)['"]?3px/, /line-?[hH]eight(?::\s*|=)['"]?1\.5px/, /flex(?::\s*|=)['"]?1px/, /pxpx/],
  },
});

define({
  name: 'onclick-component-vs-dom',
  files: {
    'Btn.tsx': `
import type { ReactNode } from 'react';
export default function Btn({ onClick, children }: { onClick?: () => void; children?: ReactNode }) {
  return <button type="button" className="btn" onClick={onClick}>{children}</button>;
}
`,
  },
  source: `
import Btn from './Btn';
export default function Page({ go }: { go: () => void }) {
  return <div className="page" onClick={go}><Btn onClick={go}>Go</Btn></div>;
}
`,
  // the DOM element gets the native listener; the custom component gets the handler as a prop or an event, not a DOM listener
  all: { not: [/<div\b[^>]*\bonClick/] },
  per: {
    vue: { has: [/<div\b[^>]*@click="go"/, /<Btn\b[^>]*(@click|:on-?[cC]lick)=/] },
    svelte: { has: [/<div\b[^>]*\bonclick=\{go\}/, /<Btn\b[^>]*\bon[cC]lick=\{go\}/] },
    // (M5: Btn is its root element, written `<button uiBtn …>`: the handler is its input, not a DOM listener)
    angular: { has: [/<div\b[^>]*\(click\)=/, [/<[\w-]*btn\b[^>]*\((click|onClick)\)=/i, /<[\w-]*btn\b[^>]*\[onClick\]=/i, /<button uiBtn\b[^>]*\[onClick\]=/]] },
  },
});

define({
  name: 'children-twice',
  source: `
import type { ReactNode } from 'react';
export default function Pair({ children }: { children?: ReactNode }) {
  return (
    <div className="pair">
      <header>{children}</header>
      <footer>{children}</footer>
    </div>
  );
}
`,
  per: {
    vue: { has: [/<header>\s*<slot\b[^>]*>\s*<\/slot>|<header>\s*<slot\s*\/>/, /<footer>\s*<slot\b[^>]*>\s*<\/slot>|<footer>\s*<slot\s*\/>/] },
    svelte: { has: [/<header>\s*\{@render children\??\.?\(\)\}/, /<footer>\s*\{@render children\??\.?\(\)\}/] },
    // ng-content projects into one place only: a template outlet, or a precise diagnostic
    angular: { has: [[/ngTemplateOutlet/]] },
  },
  alt: { angular: { message: /children|slot|content|projected|twice|more than once/i } },
});

define({
  name: 'default-prop-object-array',
  source: `
export default function Tags({ tags = ['a', 'b'], opts = { gap: 4 } }: { tags?: string[]; opts?: { gap: number } }) {
  return <ul className="tags" style={{ gap: opts.gap }}>{tags.map((t) => <li key={t}>{t}</li>)}</ul>;
}
`,
  all: { has: [/\[\s*['"]a['"]\s*,\s*['"]b['"]\s*\]/, /gap:\s*4/] },
  // Vue: an object/array default must be a factory or a destructure default, never a shared `default: [...]`
  per: { vue: { not: [/default:\s*[[{]/] } },
});

// ---------------------------------------------------------------------------------------------------------------------
// added by the second pass: forms of the cases above that the first matrix did not cover

define({
  name: 'memo-alias',
  source: `
import { memo } from 'react';
function ChipView({ label }: { label: string }) {
  return <span className="chip">{label}</span>;
}
const Chip = memo(ChipView);
export default function Chips() {
  return <div className="chips"><Chip label="a" /><Chip label="b" /></div>;
}
`,
  all: { has: [/class="chips"/, /class="chip"/], not: [/\bmemo\b/] },
});

// a number that may also be a boolean renders only when it is one; React renders 0 and NaN, never false
define({
  name: 'falsy-number-or-boolean',
  source: `
export default function Counter({ count }: { count: number | boolean }) {
  return <div className="row">{count && <b className="badge">new</b>}</div>;
}
`,
  all: { has: [/class="badge"/] },
  per: {
    vue: { has: [/v-else-if="typeof count === 'number'"[^>]*>\s*\{\{\s*count\s*\}\}/] },
    svelte: { has: [/\{:else if typeof count === 'number'\}\s*\{count\}/] },
    angular: { has: [/@else if \(typeof \w+(\(\))? === 'number'\)/] },
  },
});

// an optional number: undefined renders nothing in every target, so the value itself is the else branch
define({
  name: 'falsy-optional-number',
  source: `
export default function Counter({ count }: { count?: number }) {
  return <div className="row">{count && <b className="badge">{count}</b>}</div>;
}
`,
  all: { has: [/class="badge"/], not: [/typeof count/] },
  per: {
    vue: { has: [/<template v-else>\s*\{\{\s*count\s*\}\}\s*<\/template>/] },
    svelte: { has: [/\{:else\}\s*\{count\}/] },
  },
});

// a comparison is a boolean by its form: no branch for a number
define({
  name: 'falsy-comparison',
  source: `
export default function Counter({ count }: { count: number }) {
  return <div className="row">{count > 0 && <b className="badge">new</b>}</div>;
}
`,
  all: { has: [/class="badge"/], not: [/typeof count/, /v-else/, /\{:else/, /@else/] },
});

// the portal sits under a condition: when it turns false the content leaves the container (Vue: the Teleport is inside
// the v-if; Svelte: the {#key} block's one root is the moved element, and the attachment's teardown removes it)
define({
  name: 'portal-conditional',
  source: `
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
export default function Pop({ open, children }: { open: boolean; children?: ReactNode }) {
  return <section className="host">{open && createPortal(<aside className="pop">{children}</aside>, document.body)}</section>;
}
`,
  all: { has: [/class="pop"/, /class="host"/], not: [/createPortal/] },
  per: {
    vue: { has: [/<Teleport\b[^>]*\bv-if="open"[^>]*\bto="body"|<Teleport\b[^>]*\bto="body"[^>]*\bv-if="open"/] },
    svelte: {
      has: [
        /\{#if open\}\{#key document\.body\}<aside class="pop" \{@attach \w+\(document\.body\)\}>/,
        /<\/aside>\{\/key\}\{\/if\}/,
        /\.appendChild\(node\);\s*return \(\) => node\.remove\(\);/,
      ],
    },
    angular: { has: [...ANGULAR_PORTAL, /document\.body|\bbody\b/] },
  },
});

// several nodes (or a component) in a portal: one wrapper that lays out as its children do carries the attachment
define({
  name: 'portal-fragment',
  source: `
import { createPortal } from 'react-dom';
export default function Notes({ target }: { target: HTMLElement }) {
  return <div className="host">{createPortal(<>first<b className="second">second</b></>, target)}</div>;
}
`,
  all: { has: [/class="second"/], not: [/createPortal/] },
  per: {
    vue: { has: [/<Teleport\b[^>]*:to="target"/] },
    svelte: { has: [/\{#key target\}<div style="display: contents" \{@attach \w+\(target\)\}/, /\.remove\(\)/] },
    angular: { has: [...ANGULAR_PORTAL, /target/] },
  },
});

define({
  name: 'compound-cross-file',
  files: {
    'Card.tsx': `${PARTS}
export const Card = Object.assign(CardRoot, { Header, Body });
`,
  },
  source: `
import { Card } from './Card';
export default function Demo() {
  return (
    <Card>
      <Card.Header>Title</Card.Header>
      <Card.Body>Content text</Card.Body>
    </Card>
  );
}
`,
  // Angular writes every component of a source file into one .ts file: the parts are classes there, so no file count
  all: COMPOUND_CHECK,
  per: { vue: { has: [/<CardHeader\b/, /from '\.\/Header\.vue'/] }, svelte: { has: [/<CardHeader\b/, /from '\.\/Header\.svelte'/] } },
});

define({
  name: 'dynamic-tag-elementtype-derived',
  source: `
import type { ElementType, ReactNode } from 'react';
export default function Box({ as, children }: { as?: ElementType; children?: ReactNode }) {
  const Tag = as || 'section';
  return <Tag className="box">{children}</Tag>;
}
`,
  all: { not: [/<Tag\b[^>]*>\s*(\{\{|<slot)/] },
  per: {
    vue: { has: [/class="box"/, /<component\b[^>]*:is="Tag"/], not: [/<Tag\b/] },
    // the name of an element or a component, which <svelte:element> does not render
    svelte: { has: [/class="box"/, /<svelte:element\b[^>]*\bthis=\{Tag\}/, /<Tag class="box">/, /as\?: \(keyof SvelteHTMLElements & string\) \| Component<any>/] },
    angular: { has: [/<ng-template \[drawn\]="(?:this\.)?\w+\(\)" \[drawnProps\]="\{ className: 'box' \}"><ng-content \/><\/ng-template>/] },
  },
});

// a value computed after a discriminant guard reads the narrowed member: the narrowed type is stated with the prop's own
// declared type, which every target keeps
define({
  name: 'discriminated-union-guard',
  source: `
type Shape = { kind: 'circle'; r: number } | { kind: 'square'; side: number };
export default function ShapeView({ shape }: { shape: Shape }) {
  if (shape.kind !== 'circle') return null;
  const size = shape.r * 2;
  return <div className="circle" style={{ width: size }}>{shape.r}</div>;
}
`,
  all: { has: [/class="circle"/, /as Extract<\s*Shape,\s*\{\s*kind: 'circle';?\s*\}\s*>/], not: [/typeof shape/] },
});
