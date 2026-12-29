import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';
import type { FormUnit } from '../../../src/form/types.js';
import { writeReact } from '../../../src/writers/react/index.js';
import { PACKAGE } from '../../readers/side-by-side.js';
import { live } from './runs.js';
import { SAMPLES } from './samples.js';

/** Forms with what the other frameworks give a type by themselves, so a reader finds none written. */
const UNTYPED: Record<string, { code: string; change: (unit: FormUnit) => void }> = {
  'setters, boxes and lists that say nothing of their type': {
    code: `import { useRef, useState } from 'react';
      export function Sample() {
        const [name, setName] = useState('a'); const [list, setList] = useState([]); const box = useRef(null);
        const setShown = (next) => { setName(next); setList([...list, next]); box.current = () => next; };
        function say(...all) { setShown(all.join()); }
        return <button onClick={() => { say(1, 2); box.current?.(); }}>{name}{list.length}</button>;
      }`,
    change: () => undefined,
  },
  'attributes as HTML has them': {
    code: `export function Sample({ width }: { width?: number }) {
        return <p tabIndex="0" title={width ? 'w' : null} style={{ '--width': width, display: width ? 'none' : null }}><textarea rows="3" /></p>;
      }`,
    change: () => undefined,
  },
  'a ref of any element, a tag that is picked, and a hook that gives a pair': {
    code: `import { useRef, useState } from 'react';
      function useOn() { const [on, setOn] = useState(false); const flip = () => { setOn(!on); }; return [on, flip]; }
      export function Sample({ as = 'p' }: { as?: string }) {
        const box = useRef<HTMLElement>(null); const [on, flip] = useOn(); const Tag = as;
        return <ul ref={box}><Tag onClick={flip}>{on ? 'on' : 'off'}{box.current?.id}</Tag></ul>;
      }`,
    change: () => undefined,
  },
  'handlers that take the event of the browser, and what a caller gives beyond the props': {
    code: `import { useState } from 'react';
      export function Sample({ size }: { size?: number }) {
        const [at, setAt] = useState(0);
        const put = (n: number, e?: MouseEvent) => { setAt(n + (e ? e.offsetX : 0)); };
        const plain = () => { setAt(0); };
        return <button onClick={(e) => put(1, e)} onDoubleClick={plain}>{at}{size}</button>;
      }`,
    change: (u) => void (u.components[0]!.fallthrough = true),
  },
};

/** The type errors of each file, all checked strictly in one program. */
function errorsIn(files: Map<string, string>): Map<string, string[]> {
  const options: ts.CompilerOptions = { strict: true, noEmit: true, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2023.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'], types: [], skipLibCheck: true };
  const host = ts.createCompilerHost(options);
  const read = host.getSourceFile.bind(host);
  const exists = host.fileExists.bind(host);
  const place = (i: number): string => join(PACKAGE, `written-${i}.tsx`).replaceAll('\\', '/');
  const paths = new Map([...files].map(([name, code], i) => [place(i), { name, code }]));
  host.fileExists = (f) => paths.has(f) || exists(f);
  host.getSourceFile = (f, target, ...rest) => (paths.has(f) ? ts.createSourceFile(f, paths.get(f)!.code, target, true) : read(f, target, ...rest));
  const program = ts.createProgram([...paths.keys()], options, host);
  return new Map(
    [...paths].map(([path, { name }]) => {
      const source = program.getSourceFile(path);
      return [name, [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)].map((d) => `TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`)];
    }),
  );
}

test('live code is written with types that hold, strictly', async () => {
  const files = new Map<string, string>();
  for (const [name, { code }] of Object.entries(SAMPLES)) files.set(name, (await writeReact(live(code))).code!);
  for (const [name, { code, change }] of Object.entries(UNTYPED)) {
    const written = await writeReact(live(code, change));
    assert.deepEqual(written.refused, []);
    files.set(name, written.code!);
  }
  const typed = files.get('setters, boxes and lists that say nothing of their type')!;
  files.set('without the types', typed.replace(/: any(\[\])?/g, ''));
  const errors = errorsIn(files);
  // the check sees a file that says too little
  assert.ok(errors.get('without the types')!.some((e) => e.startsWith('TS7006')));
  errors.delete('without the types');
  for (const [name, found] of errors) assert.deepEqual(found, [], `${name}\n${files.get(name)}`);
});
