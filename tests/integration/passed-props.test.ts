import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileFile } from '../../src/pipeline.js';
import { tempProject } from '../helpers.js';
import { NO_PAGE } from '../readers/page.js';
import { CALLED } from '../readers/side-by-side.js';
import { besideReact } from './beside.js';

/**
 * A component that passes on whatever its caller gives (`{...props}` on its element) does so in the output too: with
 * its props taken whole or apart, and with an onChange that hears each letter where it ends on a text field.
 */
describe('props a component passes on', () => {
  const cases: Record<string, { source: string; props?: Record<string, unknown>; targets?: ('vue' | 'svelte' | 'angular')[] }> = {
    'props taken whole': {
      source: `import { useState, type ComponentProps } from 'react';
        function Textarea(props: ComponentProps<'textarea'>) { return <textarea rows={2} {...props} />; }
        function Box(props: ComponentProps<'div'>) { return <div className="box" {...props} />; }
        export default function T() {
          const [text, setText] = useState('hi');
          return <Box id="b"><Textarea value={text} onChange={(e) => setText(e.target.value)} /><p>{text.length}</p></Box>;
        }`,
    },
    'some of them read by name': {
      source: `import { useState, type ComponentProps } from 'react';
        type PillProps = ComponentProps<'button'> & { tone: string };
        function Pill(props: PillProps) { return <button type="button" {...props} title={props.tone}>{props.children}</button>; }
        function Field(props: ComponentProps<'input'>) { const id = props.id; return <p><input {...props} className={\`in \${props.className ?? ''}\`} />{id}</p>; }
        export default function T({ onLog }: { onLog: (s: string) => void }) {
          const [name, setName] = useState('hi');
          return <div><Field id="f" className="x" value={name} onChange={(e) => setName(e.target.value)} /><Pill tone="hot" onClick={() => onLog(name)}>say <b>{name}</b></Pill></div>;
        }`,
      props: { onLog: CALLED },
    },
    'onChange with the rest, on a text field and on a box': {
      source: `import { useState, type ComponentProps } from 'react';
        function Input({ className, type = 'text', ...props }: ComponentProps<'input'>) { return <input type={type} className={\`in \${className ?? ''}\`} {...props} />; }
        function Area({ className, ...rest }: ComponentProps<'textarea'>) { return <textarea className={className} {...rest} />; }
        function Pick({ ...rest }: ComponentProps<'select'>) { return <select {...rest} />; }
        export default function T() {
          const [text, setText] = useState('hi');
          const [on, setOn] = useState(false);
          const [size, setSize] = useState('s');
          return <div>
            <Input value={text} onChange={(e) => setText(e.target.value)} />
            <Area value={text} onChange={(e) => setText(e.target.value)} />
            <Input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
            <Pick value={size} onChange={(e) => setSize(e.target.value)}><option value="s">S</option><option value="m">M</option></Pick>
            <p>{text.length}{String(on)}{size}</p>
          </div>;
        }`,
    },
    'through two components': {
      source: `import { useState, type ComponentProps } from 'react';
        function Input({ className, ...props }: ComponentProps<'input'>) { return <input className={className} {...props} />; }
        function Search(props: ComponentProps<'input'>) { return <label>find <Input {...props} /></label>; }
        export default function T() {
          const [text, setText] = useState('hi');
          return <div><Search placeholder="Name" value={text} onChange={(e) => setText(e.target.value)} /><p>{text.length}</p></div>;
        }`,
      // (Angular says that a component's rest does not reach another component there)
      targets: ['vue', 'svelte'],
    },
    'listeners the type of the component names': {
      source: `import { useState, type ChangeEvent, type FocusEvent } from 'react';
        interface OwnProps { value: string; onChange: (e: ChangeEvent<HTMLInputElement>) => void; onFocus?: (e: FocusEvent<HTMLInputElement>) => void }
        function Whole(props: OwnProps) { return <input {...props} />; }
        function Apart({ value, ...rest }: OwnProps) { return <input value={value} {...rest} />; }
        export default function T() {
          const [text, setText] = useState('hi');
          const [seen, setSeen] = useState(0);
          return <div>
            <Whole value={text} onChange={(e) => setText(e.target.value)} onFocus={() => setSeen(seen + 1)} />
            <Apart value={text} onChange={(e) => setText(e.target.value)} />
            <p>{text.length} {seen}</p>
          </div>;
        }`,
    },
  };
  for (const [name, { source, props, targets }] of Object.entries(cases)) {
    it(name, { skip: NO_PAGE }, async () => void (await besideReact({ 'T.tsx': source }, 'T.tsx', { actions: 14, ownNames: { onLog: 'onLog' }, ...(props ? { props } : {}), ...(targets ? { targets } : {}) })));
  }

  it('says where the props cannot be taken apart', async () => {
    const said = async (body: string): Promise<string[]> => {
      const project = tempProject({ 'T.tsx': `import { useId, type ComponentProps } from 'react';\nfunction useNamed(props: object) { return Object.keys(props).length + useId(); }\n${body}\n` });
      try {
        const { targets } = await compileFile(project.file('T.tsx'), { root: project.dir, targets: ['vue', 'svelte', 'angular'], typecheck: false });
        return targets.map((x) => x.diagnostics.filter((d) => d.code === 'props-whole').map((d) => `${d.severity} ${d.line}: ${/and (also [^.]*(?:\.\w+[^.]*)?)\. In/.exec(d.message)?.[1]}`).join());
      } finally {
        project.remove();
      }
    };
    const whole = 'error 3: also uses that object as a whole';
    assert.deepEqual(await said("export default function T(props: ComponentProps<'input'>) { const id = useNamed(props); return <input id={id} {...props} />; }"), [whole, whole, whole]);
    const before = 'error 3: also reads props.title, which an attribute or a spread before it sets too';
    assert.deepEqual(await said("export default function T(props: ComponentProps<'input'>) { return <p><input title=\"a\" {...props} />{props.title}</p>; }"), [before, before, before]);
  });

  it('knows the props that a type of another file names, and those it hides', async () => {
    const said = async (base: string): Promise<boolean[]> => {
      const project = tempProject({
        'types.ts': `import type { HTMLAttributes } from 'react';\nexport interface Attributes extends HTMLAttributes<HTMLElement> { size?: number }\nexport interface Plain { size?: number }\nexport interface Base extends ${base} { label?: string }\n`,
        'T.tsx': `import type { Base } from './types';
interface Props extends Base { paused?: boolean }
function Inner({ label, size, paused }: Props) { return <i title={label}>{size}{paused ? 'off' : 'on'}</i>; }
export default function T(props: Props) { const { size = 4, label } = props; return <p title={label}><Inner {...props} size={size} /></p>; }
`,
      });
      try {
        const { targets } = await compileFile(project.file('T.tsx'), { root: project.dir, targets: ['vue', 'svelte', 'angular'], typecheck: false });
        return targets.map((x) => x.diagnostics.some((d) => d.code === 'props-whole'));
      } finally {
        project.remove();
      }
    };
    assert.deepEqual(await said('Plain'), [false, false, false]);
    assert.deepEqual(await said('Attributes'), [true, true, true]);
  });
});
