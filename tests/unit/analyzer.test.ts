import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { analyze, compile } from '../../src/index.js';
import { FIXTURES, tempProject } from '../helpers.js';

test('analyze reads components, props, hooks and features', async () => {
  const r = await analyze(join(FIXTURES, 'TodoList.tsx'));
  assert.equal(r.components.length, 1);
  const todo = r.components[0];
  assert.ok(todo);
  assert.equal(todo.name, 'TodoList');
  assert.ok(todo.exported);
  const kinds = Object.fromEntries(todo.props.map((p) => [p.name, p.kind]));
  assert.equal(kinds['children'], 'children');
  assert.equal(kinds['title'], 'node');
  assert.equal(kinds['className'], 'class');
  assert.equal(kinds['onToggle'], 'event');
  assert.equal(kinds['gap'], 'value');
  assert.ok(todo.props.find((p) => p.name === 'gap')?.hasDefault);
  for (const hook of ['useState', 'useRef', 'useEffect']) assert.ok(todo.hooks.includes(hook), hook);
  assert.equal(r.features.effects, 1);
  assert.deepEqual(r.diagnostics.filter((d) => d.severity === 'error'), []);
});

test('analyze detects Framer Motion, canvas and Tailwind', async () => {
  const card = await analyze(join(FIXTURES, 'SpringCard.tsx'));
  assert.ok(card.features.framerMotion);
  assert.ok(card.components[0]?.usesMotion);
  const waves = await analyze(join(FIXTURES, 'CanvasWaves.tsx'));
  assert.ok(waves.features.canvas2d);
  assert.ok(waves.components[0]?.usesCanvas);
  assert.ok(waves.features.tailwind);
});

test('app-level patterns fail fast with structured diagnostics', async () => {
  const p = tempProject({
    'Guard.tsx': "import React from 'react';\nexport class Guard extends React.Component<{ children?: React.ReactNode }, { bad: boolean }> { state = { bad: false }; componentDidCatch() { this.setState({ bad: true }); } render() { return this.state.bad ? <i /> : <div>{this.props.children}</div>; } }\n",
    'Klass.tsx': "import React from 'react';\nexport class Klass extends React.Component { render() { return <div />; } }\n",
    'Store.tsx': "import { useSelector } from 'react-redux';\nexport function Store() { const n = useSelector((s: { n: number }) => s.n); return <b>{n}</b>; }\n",
    'Styled.tsx': "import styled from 'styled-components';\nconst Box = styled.div`color: red;`;\nexport function Styled() { return <Box />; }\n",
    'action.tsx': "'use server';\nexport async function save() { return 1; }\n",
    'Nav.tsx': "import { useRouter } from 'next/navigation';\nexport function Nav() { const r = useRouter(); return <a onClick={() => r.push('/')}>Go</a>; }\n",
  });
  try {
    const codes = async (name: string): Promise<string[]> => {
      const r = await compile(p.file(name), { targets: ['vue'] });
      return r.targets.flatMap((t) => t.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code));
    };
    assert.ok((await codes('Guard.tsx')).includes('class-component'));
    assert.ok((await codes('action.tsx')).includes('server-action'));
    assert.ok((await codes('Nav.tsx')).includes('next-app-api'));
    for (const name of ['Guard.tsx', 'action.tsx', 'Nav.tsx']) {
      assert.equal((await compile(p.file(name), { targets: ['vue'] })).status, 'unsupported', name);
    }
    // a class that can be written as a function, a store of a library that is mapped and styled-components convert
    for (const name of ['Klass.tsx', 'Store.tsx', 'Styled.tsx']) assert.deepEqual(await codes(name), [], name);
  } finally {
    p.remove();
  }
});

test('local .ts, .css imports and cn() resolve across files', async () => {
  const p = tempProject({
    'lib/utils.ts': "export function cn(...parts: (string | false | undefined)[]) { return parts.filter(Boolean).join(' '); }\n",
    'ui/theme.ts': "export const SIZES = { sm: 'px-2', lg: 'px-6' } as const;\nexport type Size = keyof typeof SIZES;\n",
    'ui/chip.css': '.chip { border-radius: 999px; }\n',
    'ui/Chip.tsx': "import { cn } from '../lib/utils';\nimport { SIZES, type Size } from './theme';\nimport './chip.css';\nexport function Chip({ size = 'sm', active }: { size?: Size; active?: boolean }) { return <span className={cn('chip', SIZES[size], active && 'bg-black')}>Chip</span>; }\n",
  });
  try {
    const r = await analyze(p.file('ui/Chip.tsx'));
    assert.deepEqual(r.graph.slice().sort(), ['lib/utils.ts', 'ui/Chip.tsx', 'ui/chip.css', 'ui/theme.ts']);
    assert.deepEqual(r.features.cssImports, ['ui/chip.css']);
    const c = await compile(p.file('ui/Chip.tsx'));
    for (const t of c.targets) assert.ok(t.validated, `${t.target} validated`);
    const vue = c.targets.find((t) => t.target === 'vue');
    const sfc = vue?.files.find((f) => f.path === 'ui/Chip.vue');
    assert.ok(sfc);
    assert.match(sfc.contents, /import \{ cn \} from '\.\.\/lib\/utils'/);
    // the component's own stylesheet moves into its <style>; Svelte keeps it global
    assert.doesNotMatch(sfc.contents, /chip\.css/);
    assert.match(sfc.contents, /<style>\s*\.chip \{\s*border-radius: 999px;\s*\}\s*<\/style>/);
    assert.ok(!vue?.files.some((f) => f.path.endsWith('.css')));
    const svelte = c.targets.find((t) => t.target === 'svelte')?.files.find((f) => f.path === 'ui/Chip.svelte');
    assert.match(svelte?.contents ?? '', /<style>\s*:global \{\s*\.chip \{\s*border-radius: 999px;\s*\}\s*\}\s*<\/style>/);
  } finally {
    p.remove();
  }
});

test('a stylesheet two files import stays one file, imported by both', async () => {
  const p = tempProject({
    'ui/shared.css': '.pill { border-radius: 999px; }\n',
    'ui/A.tsx': "import './shared.css';\nexport function A() { return <span className=\"pill\">A</span>; }\n",
    'ui/B.tsx': "import './shared.css';\nimport { A } from './A';\nexport function B() { return <div className=\"pill\"><A /></div>; }\n",
  });
  try {
    const c = await compile(p.file('ui/B.tsx'), { targets: ['vue', 'svelte'] });
    for (const t of c.targets) {
      assert.ok(t.validated, t.target);
      assert.ok(t.files.some((f) => f.path === 'ui/shared.css'), t.target);
      for (const name of ['A', 'B']) assert.match(t.files.find((f) => f.path === `ui/${name}.${t.target}`)?.contents ?? '', /import '\.\/shared\.css'/, `${t.target} ${name}`);
    }
  } finally {
    p.remove();
  }
});
