import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { unitText } from '../../../src/form/text.js';
import { compile } from '../../../src/index.js';
import { ownFile, type OwnFile } from '../../../src/readers/angular/own-helpers.js';
import { CONTROLLED_FILE, DEFAULT_VALUE_FILE } from '../../../src/targets/angular/controlled.js';
import { MOTION_FILE } from '../../../src/targets/angular/motion-directive.js';
import { MOTION_DRAG_FILE, MOTION_LAYOUT_FILE } from '../../../src/targets/angular/motion-layout.js';
import { BIND_REF_FILE } from '../../../src/targets/angular/refs.js';
import { SPREAD_FILE } from '../../../src/targets/angular/spread.js';
import { PACKAGE } from '../side-by-side.js';
import { component, read, unitsOf, unreadIn } from './samples.js';

/**
 * Morph's own files and functions are known by every word in them. When the compiler writes one of them another way, these
 * tests say so before anything is read wrongly.
 */
const FILES: Record<OwnFile, string> = { motion: MOTION_FILE, 'motion-layout': MOTION_LAYOUT_FILE, 'motion-drag': MOTION_DRAG_FILE, spread: SPREAD_FILE, 'bind-ref': BIND_REF_FILE, controlled: CONTROLLED_FILE, 'default-value': DEFAULT_VALUE_FILE };
for (const [name, code] of Object.entries(FILES)) {
  test(`${name}: the file Morph writes now is known by its text, and not with one word more`, () => {
    assert.equal(ownFile(code), name);
    assert.equal(ownFile(code.replaceAll("'", '"').replaceAll('\n  ', '\n\t')), name);
    assert.equal(ownFile(`${code}\nexport const more = 1;\n`), null);
  });
}

const FOLDER = mkdtempSync(join(PACKAGE, '.test-build-own-'));
after(() => rmSync(FOLDER, { recursive: true, force: true }));

async function angular(name: string, code: string): Promise<Record<string, string>> {
  const file = join(FOLDER, `${name}.tsx`);
  writeFileSync(file, code);
  const made = await compile(file, { targets: ['angular'], validate: false });
  return Object.fromEntries((made.targets.find((x) => x.target === 'angular')?.files ?? []).filter((f) => f.kind !== 'report').map((f) => [f.path, f.contents]));
}

/** What makes Morph write each of its functions, and what the form has in its place. */
const FUNCTIONS: Record<string, { react: string; has: string }> = {
  toPx: { react: "export function Bar({ size }: { size: number }) {\n  return <p style={{ width: size }}>a</p>;\n}\n", has: 'width: size' },
  toStyle: { react: "import type { CSSProperties } from 'react';\nexport function Box({ look }: { look: CSSProperties }) {\n  return <p style={look}>a</p>;\n}\n", has: 'style={look}' },
  lazyBox: {
    react:
      "import { useEffect, useRef, useState, type RefObject } from 'react';\nfunction useLatest(box: RefObject<number>, n: number) {\n  useEffect(() => {\n    box.current = n;\n  }, [n, box]);\n}\nexport function Lazy({ start }: { start: number }) {\n  const box = useRef(start);\n  const [n, setN] = useState(0);\n  useLatest(box, n);\n  return <button onClick={() => setN(box.current + 1)}>{n}</button>;\n}\n",
    has: 'box box: {\n    current: number;\n  } = start',
  },
  hasProvider: {
    react:
      "import { createContext, useContext, type ReactNode } from 'react';\nconst Name = createContext<{ of: string } | null>(null);\nfunction useName() {\n  const name = useContext(Name);\n  if (!name) throw new Error('no name');\n  return name;\n}\nexport function Shown() {\n  return <p>{useName().of}</p>;\n}\nexport function Named({ of, children }: { of: string; children: ReactNode }) {\n  return <Name.Provider value={{ of }}>{children}</Name.Provider>;\n}\n",
    has: 'if (!name) throw',
  },
  given: { react: "import type { ComponentProps } from 'react';\nexport function Field({ label, ...rest }: { label: string } & ComponentProps<'input'>) {\n  return <label>{label}<input {...rest} /></label>;\n}\n", has: '{...' },
};
for (const [name, { react, has }] of Object.entries(FUNCTIONS)) {
  test(`${name}: the function Morph writes now is read as what it stands for`, async () => {
    const files = await angular(name, react);
    const [file, code] = Object.entries(files).find(([, x]) => x.includes(`function ${name}`)) ?? [];
    assert.ok(file && code, `${name} is not written for this component any more: ${Object.keys(files).join(', ')}`);
    const units = unitsOf(files);
    assert.deepEqual(unreadIn(units), []);
    const unit = units.get(file)!;
    assert.ok(unit.trusted!.some((x) => x.code === 'angular-own-function'));
    assert.ok(unitText(unit).includes(has), unitText(unit));
    assert.ok(!unitText(unit).includes(`${name}(`));

    // with one word changed it is code like any other
    const changed = code.replace(new RegExp(`(function ${name}[\\s\\S]*?)\\breturn\\b`), '$1debugger; return');
    assert.notEqual(changed, code);
    const other = unitsOf({ ...files, [file]: changed }).get(file)!;
    assert.ok(!other.trusted?.some((x) => x.code === 'angular-own-function' && x.message.startsWith(name)));
  });
}

test('the two animation directives of one element are read as one element only when they are told the same transition', () => {
  const files = { 'motion.directive.ts': MOTION_FILE, 'motion-layout.directive.ts': MOTION_LAYOUT_FILE };
  const imports = "import { Motion } from './motion.directive';\nimport { MotionLayout } from './motion-layout.directive';";
  const box = (values: string, layout: string): string[] => {
    const code = component(`<p [motion]="{ animate: { x: 1 }${values} }" [motionLayout]="{ layout: true${layout} }">a</p>`, '', { imports, meta: 'imports: [Motion, MotionLayout],' });
    return read(code, files).unread.map((u) => u.code);
  };
  const spring = (stiffness: number): string => `, transition: { type: 'spring', stiffness: ${stiffness} }`;
  assert.deepEqual(box(spring(400), spring(400)), []);
  assert.deepEqual(box('', ''), []);
  // the element comes in as in React, and moves to its new place another way
  assert.deepEqual(box(spring(400), spring(401)), ['angular-motion-transition']);
  assert.deepEqual(box(spring(400), ''), ['angular-motion-transition']);
  assert.deepEqual(box('', spring(400)), ['angular-motion-transition']);
});

test('the layout animation is told the corners and shadows the style has, and no others', () => {
  const box = (attributes: string): string[] => {
    const code = component(`<p ${attributes}>a</p>`, "  protected readonly look = input<Record<string, string>>({});", { imports: "import { MotionLayout } from './motion-layout.directive';", meta: 'imports: [MotionLayout],' });
    return read(code, { 'motion-layout.directive.ts': MOTION_LAYOUT_FILE }).unread.map((u) => u.code);
  };
  assert.deepEqual(box('[style]="{ borderRadius: \'16px\' }" [motionLayout]="{ layout: true, corrected: { borderRadius: 16 } }"'), []);
  assert.deepEqual(box('style="border-radius: 16px; color: red" [motionLayout]="{ layout: true, corrected: { borderRadius: 16 } }"'), []);
  assert.deepEqual(box('style="color: red" [motionLayout]="{ layout: true }"'), []);
  assert.deepEqual(box('style="border-radius: 16px" [motionLayout]="{ layout: true, corrected: { borderRadius: 8 } }"'), ['angular-motion-corrected']);
  // React would keep these corners round while the element is scaled, and this one pulls them
  assert.deepEqual(box('style="border-radius: 16px" [motionLayout]="{ layout: true }"'), ['angular-motion-corrected']);
  assert.deepEqual(box('[style]="look()" [motionLayout]="{ layout: true }"'), ['angular-motion-corrected']);
});

test('what a hook reads of its parameter outside untracked is followed, since the member may stand for a signal', () => {
  const form = (body: string): string => {
    const file = 'hooks/use-title.ts';
    const code = `import { afterRenderEffect, linkedSignal, untracked } from '@angular/core';\nexport function useTitle(options: { title: string }) {\n${body}\n}\n`;
    const unit = unitsOf({ [file]: code }).get(file)!;
    assert.deepEqual(unit.unread, []);
    return unitText(unit);
  };
  const starts = form('  const title = linkedSignal(() => options.title);\n  return title;');
  assert.match(starts, /cell title = options\.title\n\s*effect before-update \[options\.title\] \{\n\s*\$write\(title, options\.title\);/);
  const keeps = form('  const title = linkedSignal(() => untracked(() => options.title));\n  return title;');
  assert.ok(keeps.includes('cell title = options.title') && !keeps.includes('effect'), keeps);
  const again = (read: string): string => form(`  afterRenderEffect(() => {\n    ${read}untracked(() => {\n      document.title = options.title;\n    });\n  });`);
  assert.match(again('options.title;\n    '), /effect before-paint \[options\.title\]/);
  assert.match(again(''), /effect before-paint mount/);
});

test("a project's own directive with one of these names is not taken for Morph's", () => {
  const code = component('<input controlled [value]="a" />', "  protected readonly a = 'x';", { imports: "import { Controlled } from './controlled.directive';", meta: 'imports: [Controlled],' });
  const mine = "import { Directive } from '@angular/core';\n@Directive({ selector: '[controlled]' })\nexport class Controlled {}\n";
  assert.deepEqual(read(code, { 'controlled.directive.ts': mine }).unread.map((u) => u.code), ['angular-directive']);
  assert.deepEqual(read(code, { 'controlled.directive.ts': CONTROLLED_FILE }).unread, []);
});
