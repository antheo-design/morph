/**
 * Text children and tags chosen by a value, on Angular. Children typed as text are a `children` input (a list type takes
 * several pieces as one array); a render-body guard that reads an input runs in ngOnInit, once Angular set the inputs.
 * A tag held in a variable whose values are a known set of elements (a prop typed as a union of tag names, a lookup in
 * a constant table of intrinsic or motion elements) is an `@switch` with one branch per tag, the children written once.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

const errors = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code}: ${d.message}`);

/** Converts in a temp project and compiles the output against that project's packages. */
async function angular(files: Record<string, string>, entry = 'Entry.tsx'): Promise<{ ng: TargetResult; code: string; problems: string[] }> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['angular'], validate: false });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    const { problems } = await compileAngular(ng.files, false, p.dir);
    return { ng, code: ng.files.map((f) => f.contents).join('\n'), problems: problems.map((x) => `${x.path}: ${x.message}`) };
  } finally {
    p.remove();
  }
}

test('Angular text children: a guard reading the text runs in ngOnInit; split, length, a default and a list of pieces bind', async () => {
  const { ng, code, problems } = await angular({
    'Entry.tsx': `
export function Reveal({ children, className }: { children: string; className?: string }) {
  if (typeof children !== 'string') {
    throw new Error('children must be a string');
  }
  const words = children.split(' ');
  return (
    <div className={className}>
      {words.map((word, i) => <span key={i} style={{ opacity: (i + 1) / words.length }}>{word}</span>)}
      <i>{children.length}</i>
    </div>
  );
}
export function Spin({ children = 'hello' }: { children?: string }) {
  return <p>{children.split('').map((l, i) => <b key={i}>{l}</b>)}</p>;
}
export function Join({ children }: { children: string | string[] }) {
  return <p>{Array.isArray(children) ? children.join('') : children}</p>;
}
export function Demo({ name }: { name: string }) {
  return (
    <div>
      <Reveal className="a">one two three</Reveal>
      <Spin>abc</Spin>
      <Spin />
      <Join>Hi {name}</Join>
    </div>
  );
}
`,
  });
  assert.deepEqual(problems, []);
  assert.deepEqual(errors(ng), []);
  // the guard reads a required input: not in the constructor, where Angular has set no input yet
  assert.match(code, /ngOnInit\(\): void \{\s*if \(typeof this\.children\(\) !== 'string'\)/);
  assert.doesNotMatch(code, /constructor\(\) \{\s*if \(typeof this\.children\(\)/);
  assert.match(code, /children = input\.required<string>\(\)/);
  assert.match(code, /children = input\('hello'\)/);
  // (M5: Reveal, Spin and Join are their root elements, every value a caller gives bound)
  assert.match(code, /<div uiReveal \[className\]="'a'" \[children\]="'one two three'"><\/div>/);
  assert.match(code, /<p uiSpin \[children\]="'abc'"><\/p>/);
  // React passes `Hi {name}` as two pieces, which the list type takes as one array
  assert.match(code, /<p uiJoin \[children\]="\['Hi ', name\(\)\]"><\/p>/);
});

test('Angular text children: several pieces given to a child typed as one string stay reported', async () => {
  const { ng } = await angular({
    'Entry.tsx': `
export function Label({ children }: { children: string }) {
  return <b>{children.toUpperCase()}</b>;
}
export function Demo({ name }: { name: string }) {
  return <Label>Hi {name}</Label>;
}
`,
  });
  assert.ok(errors(ng).some((e) => e.startsWith('angular-children-value:') && /not one text or value/.test(e)), errors(ng).join(' | '));
});

test('Angular dynamic tag: a prop typed as a union of tag names is an @switch, an `as` prop read through this', async () => {
  const { ng, code, problems } = await angular({
    'Entry.tsx': `
type Level = 'h1' | 'h2' | 'p';
export function Title({ text, as: Tag = 'h1', tag: Inline = 'b' }: { text: string; as?: Level; tag?: 'b' | 'i' }) {
  return (
    <div>
      <Tag className="title" tabIndex={0} onClick={() => console.log(text)}>
        <span>{text}</span>
      </Tag>
      <Inline>{text}</Inline>
    </div>
  );
}
export function Demo() {
  return <Title text="Hello" as="h2" />;
}
`,
  });
  assert.deepEqual(problems, []);
  assert.deepEqual(errors(ng), []);
  // `as` is a keyword of Angular's expression lexer
  assert.match(code, /@switch \(this\.as\(\)\) \{/);
  for (const tag of ['h1', 'h2', 'p']) assert.match(code, new RegExp(`@case \\('${tag}'\\) \\{\\s*<${tag} class="title" \\[attr\\.tabindex\\]="0" \\(click\\)="console\\.log\\(text\\(\\)\\)">\\s*<ng-container \\[ngTemplateOutlet\\]="tagContent" />\\s*</${tag}>`));
  // the children are written once
  assert.equal(code.match(/<span>\{\{ text\(\) \}\}<\/span>/g)?.length, 1);
  assert.match(code, /@switch \(tag\(\)\) \{\s*@case \('b'\)/);
  assert.match(code, /import \{ NgTemplateOutlet \} from '@angular\/common'/);
});

test('Angular dynamic tag: a lookup in a constant table of elements is an @switch over its keys; motion elements share one [motion]', async () => {
  const { ng, code, problems } = await angular({
    'node_modules/framer-motion/package.json': '{ "name": "framer-motion", "version": "1.0.0", "types": "./index.d.ts" }\n',
    'node_modules/framer-motion/index.d.ts': [
      'type El = (props: { className?: string; initial?: unknown; animate?: unknown; children?: unknown }) => unknown;',
      'export declare const motion: { p: El; span: El; h2: El };',
      '',
    ].join('\n'),
    'Entry.tsx': `
import { motion } from 'framer-motion';
const plain = { title: 'h3', note: 'small' } as const;
const animated = { p: motion.p, span: motion.span, h2: motion.h2 } as const;
export function Fade({ text, as = 'p', kind = 'title' }: { text: string; as?: keyof typeof animated; kind?: keyof typeof plain }) {
  const Animated = animated[as];
  const Plain = plain[kind];
  return (
    <section>
      <Animated className="fade" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>{text}</Animated>
      <Plain>{text}</Plain>
    </section>
  );
}
`,
  });
  assert.deepEqual(problems, []);
  assert.deepEqual(errors(ng), []);
  assert.match(code, /@switch \(this\.as\(\)\) \{/);
  for (const tag of ['p', 'span', 'h2']) assert.match(code, new RegExp(`@case \\('${tag}'\\) \\{\\s*<${tag} \\[motion\\]="animatedMotion" class="fade"><ng-container \\[ngTemplateOutlet\\]="animatedContent" /></${tag}>`));
  // one member for every branch's motion props, and the table holds tag names (no motion export on Angular)
  assert.equal(code.match(/computed<MotionProps>|: MotionProps =/g)?.length, 1);
  assert.match(code, /const animated = \{\s*p: 'p',\s*span: 'span',\s*h2: 'h2',?\s*\} as const;/);
  assert.match(code, /@switch \(kind\(\)\) \{\s*@case \('title'\) \{\s*<h3>/);
  assert.match(code, /@case \('note'\) \{\s*<small>/);
});

test('Angular dynamic tag: a tag of an open type is drawn as the element it names, one of a few computed names by a switch', async () => {
  const { ng } = await angular({
    'Entry.tsx': `
export function Box({ as: Tag = 'div', level = 2, text }: { as?: string; level?: number; text: string }) {
  const H = \`h\${level}\` as 'h3';
  return (
    <div>
      <Tag>{text}</Tag>
      <H>{text}</H>
    </div>
  );
}
`,
  });
  assert.deepEqual(errors(ng), []);
  assert.equal(ng.status, 'clean');
  const code = ng.files.map((f) => f.contents).join('\n');
  assert.match(code, /<ng-template \[drawn\]="this\.as\(\)">\{\{ text\(\) \}\}<\/ng-template>/);
  // (the type of the name says 'h3', whatever it is)
  assert.match(code, /@switch \(\$any\(H\(\)\)\) \{/);
  for (const level of [1, 2, 3, 4, 5, 6]) assert.match(code, new RegExp(`@case \\('h${level}'\\) \\{\\s*<h${level}>`));
});
