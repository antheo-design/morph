import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileFile } from '../../src/pipeline.js';
import { tempProject } from '../helpers.js';
import { NO_PAGE } from '../readers/page.js';
import { besideReact } from './beside.js';

/**
 * What a component's callback gives back is the component's to use (`setKey(onCreate(name))`). A callback written in place
 * keeps its result when the output gives it a name, or a line that holds a value of its render.
 */
describe('what a callback of a component gives back', () => {
  const PANEL = `import { useState } from 'react';
    type Make = (name: string, count: number) => Promise<string> | string;
    function Panel({ label, onMake }: { label: string; onMake: Make }) {
      const [got, setGot] = useState('none');
      return <p><button onClick={async () => { const made = await onMake(label, got.length); setGot(String(made)); }}>{label}</button><i>{got}</i></p>;
    }`;
  const cases: Record<string, string> = {
    'an expression too long for the markup': `${PANEL}
      export default function T() {
        return <div><Panel label="a" onMake={(name, count) => ['key', name, String(count), 'made for the panel that asked for it'].join('-')} /></div>;
      }`,
    'a value of the render, read later': `${PANEL}
      const list = (on: boolean) => (on ? ['x', 'y'] : []);
      export default function T() {
        const [made, setMade] = useState<string[]>([]);
        const [on, setOn] = useState(true);
        return <div>
          <Panel label="b" onMake={(name) => new Promise((resolve) => { setMade((m) => [...m, name]); setOn(!on); resolve(name + list(on).length + (on ? 'on' : 'off')); })} />
          <b>{made.join()} {String(on)}</b>
        </div>;
      }`,
    'a setter gives nothing': `import { useState } from 'react';
      type Before = (n: number) => boolean | void;
      function Ask({ onBefore }: { onBefore: (n: number) => boolean | void }) {
        const [said, setSaid] = useState('');
        return <p><button onClick={() => setSaid(said + (onBefore(said.length) ? 'yes ' : 'no '))}>ask</button><i>{said}</i></p>;
      }
      function Named({ onBefore }: { onBefore: Before }) {
        const [said, setSaid] = useState('');
        return <p><button onClick={() => setSaid(said + (onBefore(said.length) ? 'yes ' : 'no '))}>ask</button><i>{said}</i></p>;
      }
      export default function T() {
        const [note, setNote] = useState('');
        return <div><Ask onBefore={() => setNote('sent')} /><Named onBefore={(n) => setNote('sent ' + n)} /><Ask onBefore={(n) => n > 2} /><b>{note}</b></div>;
      }`,
    'a count that goes on': `import { useRef, useState } from 'react';
      function Next({ onNext }: { onNext: () => number }) {
        const [n, setN] = useState(0);
        return <p><button onClick={() => setN(onNext())}>next</button><i>{n}</i></p>;
      }
      export default function T() {
        const last = useRef(4);
        const [open, setOpen] = useState(false);
        return <div><Next onNext={() => (last.current += 2)} /><Next onNext={() => (open ? 1 : 2)} /><button onClick={() => setOpen(!open)}>{String(open)}</button></div>;
      }`,
  };
  for (const [name, source] of Object.entries(cases)) {
    it(name, { skip: NO_PAGE }, async () => void (await besideReact({ 'T.tsx': source }, 'T.tsx', { actions: 8 })));
  }

  // the component and its caller have to agree whether a callback is an event of the component or a function it is given
  it('callbacks whose type has a name', { skip: NO_PAGE }, async () => {
    const button = '{ const [n, setN] = useState(0); return <button title={String(n)} onMouseDown={() => setN(n + 1)}';
    const files = {
      'types.ts': `export type Far = (id: string) => void;\nexport interface Called { (id: string): void }\nexport interface More { onPick: Far; id: string }\n`,
      'T.tsx': `import { useState, type MouseEventHandler } from 'react';
        import type { Called, Far, More } from './types';
        type Pick = (id: string) => void;
        type Maybe = Pick | undefined;
        type Of<V> = (value: V) => void;
        function Near({ id, onPick }: { id: string; onPick: Pick }) ${button} onClick={() => onPick(id)}>{id}</button>; }
        function Perhaps({ id, onPick }: { id: string; onPick?: Maybe }) ${button} onClick={() => onPick?.(id)}>{id}</button>; }
        function Away({ id, onPick }: { id: string; onPick: Far }) ${button} onClick={() => onPick(id)}>{id}</button>; }
        function Inherited({ id, onPick }: More) ${button} onClick={() => onPick(id)}>{id}</button>; }
        function Shaped({ id, onPick }: { id: string; onPick: Called }) ${button} onClick={() => onPick(id)}>{id}</button>; }
        function Generic({ id, onPick }: { id: string; onPick: Of<string> }) ${button} onClick={() => onPick(id)}>{id}</button>; }
        function Go({ onGo }: { onGo: MouseEventHandler<HTMLButtonElement> }) ${button} onClick={onGo}>go</button>; }
        export default function T() {
          const [picked, setPicked] = useState('');
          const pick = (id: string) => setPicked(picked + id);
          return <div>
            <Near id="a" onPick={setPicked} /><Perhaps id="b" onPick={(x) => setPicked(picked + x)} /><Perhaps id="c" />
            <Away id="d" onPick={pick} /><Inherited id="e" onPick={pick} /><Shaped id="f" onPick={pick} /><Generic id="g" onPick={pick} />
            <Go onGo={() => setPicked(picked + '!')} /><p>{picked}</p>
          </div>;
        }`,
    };
    await besideReact(files, 'T.tsx', { actions: 30 });
  });

  // a function that calls hand the values of their render cannot be the listener of an event too
  it('Angular: a function a library part calls keeps its own arguments', async () => {
    const project = tempProject({
      'T.tsx': `import { useState } from 'react';
import { Collapsible } from 'radix-ui';
export default function T() {
  const [open, setOpen] = useState(false);
  const [log, setLog] = useState('');
  const change = (next: boolean) => { if (next === open) return; setOpen(next); setLog(log + (open ? 'a' : 'b')); };
  return (
    <Collapsible.Root open={open} onOpenChange={change}>
      <Collapsible.Trigger>more</Collapsible.Trigger>
      <button onClick={() => { setLog(''); setOpen(false); change(true); }}>again</button>
      <p>{log}</p>
    </Collapsible.Root>
  );
}
`,
    });
    try {
      const { targets } = await compileFile(project.file('T.tsx'), { root: project.dir, targets: ['angular'], typecheck: false });
      const code = targets[0]!.files.map((f) => f.contents).join('\n');
      assert.match(code, /change = \(next: boolean\) =>/);
      assert.deepEqual(targets[0]!.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code), ['late-read']);
    } finally {
      project.remove();
    }
  });
});
