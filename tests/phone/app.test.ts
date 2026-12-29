import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, it } from 'node:test';
import { phoneLines } from '../../src/cli/live.js';
import { packagesOf, writeApp } from '../../src/phone/app.js';
import { phoneComponent, shownFile, type PhoneComponent } from '../../src/phone/component.js';
import { PACKAGE_ROOT, tempProject } from '../helpers.js';

const ends: (() => void)[] = [];
afterEach(() => {
  for (const end of ends.splice(0)) end();
});
function folder(files: Record<string, string> = {}): { dir: string; read: (path: string) => string; has: (path: string) => boolean; write: (path: string, text: string) => void } {
  const project = tempProject(files);
  ends.push(project.remove);
  // (a test project comes with a tsconfig of its own)
  if (!Object.keys(files).length) rmSync(project.file('tsconfig.json'));
  return {
    dir: project.dir,
    read: (path) => readFileSync(join(project.dir, path), 'utf8'),
    has: (path) => existsSync(join(project.dir, path)),
    write: (path, text) => writeFileSync(join(project.dir, path), text),
  };
}
const component = (files: Record<string, string>): PhoneComponent => ({ name: 'Switch', status: 'clean', diagnostics: [], staying: [], files: new Map(Object.entries({ 'src/shown.ts': 'export const shown = 1;\n', ...files })) });
const ONE = component({ 'src/component/Switch.tsx': "import { View } from 'react-native';\nimport * as Haptics from 'expo-haptics';\n", 'src/component/old.ts': 'export {};\n' });

describe('phone: the app', () => {
  it('is what stands in phone-app/ now', () => {
    execFileSync(process.execPath, [join(PACKAGE_ROOT, 'scripts', 'phone-app.mjs'), '--check'], { stdio: 'pipe' });
  });

  it('is a whole Expo project with the packages its files import', () => {
    const app = folder();
    const { written, install } = writeApp(app.dir, ONE, { port: 47470 });
    assert.ok(install);
    for (const path of ['App.tsx', 'index.ts', 'package.json', 'app.json', 'tsconfig.json', 'src/Stage.tsx', 'src/capsule/runtime/store.ts', 'src/component/Switch.tsx']) assert.ok(written.includes(path), path);
    assert.equal(app.read('src/shown.ts'), 'export const shown = 1;\n', 'the component’s own, not the empty one');
    const { dependencies, main } = JSON.parse(app.read('package.json')) as { dependencies: Record<string, string>; main: string };
    assert.ok(app.has(main));
    for (const name of ['expo', 'react', 'react-native', 'expo-haptics', 'expo-constants', 'expo-status-bar', 'react-native-gesture-handler', 'react-native-reanimated', 'react-native-worklets', 'react-native-safe-area-context']) assert.match(dependencies[name] ?? '', /^[~^]?\d/, `${name} has a version`);
    assert.equal((JSON.parse(app.read('app.json')) as { expo: { extra: { morphPort: number } } }).expo.extra.morphPort, 47470);
    // no file asks for one that is not there
    for (const path of written.filter((p) => /\.tsx?$/.test(p) && !p.startsWith('src/component/'))) {
      for (const [, from] of app.read(path).matchAll(/from '(\.[^']*)'/g)) {
        const at = join(path, '..', from!).replaceAll('\\', '/');
        assert.ok(['.ts', '.tsx'].some((end) => app.has(at + end)), `${path} imports ${from}`);
      }
    }
  });

  it('is brought up to date with the component, and nothing else is touched', () => {
    const app = folder();
    writeApp(app.dir, ONE, { port: 47470 });
    assert.deepEqual(writeApp(app.dir, ONE, { port: 47470 }).written, []);
    const next = component({ 'src/component/Switch.tsx': "import { View } from 'react-native';\n" });
    const again = writeApp(app.dir, next, { port: 47470 });
    assert.deepEqual(again, { folder: app.dir, written: ['src/component/Switch.tsx'], kept: [], install: false }, 'a package that is no longer needed stays: a person may use it');
    assert.ok(!app.has('src/component/old.ts'), 'a file the component no longer has goes');
  });

  it('leaves what a person changed as it is', () => {
    const app = folder();
    writeApp(app.dir, ONE, { port: 47470 });
    app.write('src/look.ts', 'export const mine = 1;\n');
    app.write('src/component/Switch.tsx', 'changed\n');
    const own = JSON.parse(app.read('package.json')) as { name: string; dependencies: Record<string, string> };
    app.write('package.json', JSON.stringify({ ...own, name: 'mine', dependencies: { ...own.dependencies, expo: '58.0.0', zod: '4.0.0' } }));
    const { written, kept } = writeApp(app.dir, ONE, { port: 5000 });
    assert.deepEqual(kept, ['src/look.ts']);
    assert.deepEqual(written.sort(), ['app.json', 'package.json', 'src/component/Switch.tsx']);
    assert.equal(app.read('src/look.ts'), 'export const mine = 1;\n');
    const now = JSON.parse(app.read('package.json')) as typeof own;
    assert.deepEqual([now.name, now.dependencies.expo, now.dependencies.zod], ['mine', '58.0.0', '4.0.0']);
  });

  it('goes into no folder that holds something else, and removes nothing a changed record names', () => {
    const other = folder({ 'notes.txt': 'mine' });
    assert.throws(() => writeApp(other.dir, ONE, { port: 1 }), /other files in it/);
    assert.ok(!other.has('package.json'));
    const app = folder({ 'a.txt': 'mine' });
    app.write('.antheo-morph.json', JSON.stringify({ morph: 'phone-app', files: { 'src/component/../../a.txt': '' } }));
    assert.throws(() => writeApp(app.dir, ONE, { port: 1 }), /other files in it/);
    assert.ok(app.has('a.txt'));
    assert.throws(() => writeApp(folder().dir, { ...ONE, files: new Map() }, { port: 1 }), /could not be converted/);
  });

  it('takes no file away outside of its folder, whatever the record of a cloned app says', () => {
    const outside = folder({ 'precious.txt': 'mine' });
    const phone = join(outside.dir, 'phone');
    const record = (path: string): void => {
      mkdirSync(phone, { recursive: true });
      writeFileSync(join(phone, '.antheo-morph.json'), JSON.stringify({ morph: 'phone-app', files: { [path]: 'x' } }));
    };
    for (const path of ['src/component/..\\..\\..\\precious.txt', 'src/component\\..\\..\\..\\precious.txt', 'src/component/./../../../precious.txt', 'src/component//precious.txt', 'src/component/C:precious.txt']) {
      record(path);
      assert.throws(() => writeApp(phone, ONE, { port: 1 }), /other files in it/, path);
      assert.equal(outside.read('precious.txt'), 'mine');
    }
    // a folder of the app that is a way out of it
    rmSync(phone, { recursive: true });
    record('src/component/precious.txt');
    mkdirSync(join(phone, 'src'));
    symlinkSync(outside.dir, join(phone, 'src/component'), 'junction');
    assert.throws(() => writeApp(phone, ONE, { port: 1 }));
    assert.equal(outside.read('precious.txt'), 'mine');
  });

  it('finds the packages of imports of every kind', () => {
    assert.deepEqual(packagesOf(new Map([['a.tsx', "import type { X } from '@scope/one/deep';\nexport * from 'two/more';\nconst x = () => import('three');\nimport './near';"], ['b.json', '{"from": "four"}']])).filter((n) => !/^(expo|react)/.test(n)), ['@scope/one', 'three', 'two']);
  });
});

describe('phone: the component', () => {
  it('is converted with its state ready to be packed', async () => {
    const project = folder({ 'ui/Counter.tsx': `import { useState } from 'react';
export function Counter({ start = 0, onPick }: { start?: number; onPick?: (n: number) => void }) {
  const [count, setCount] = useState(start);
  return <button onClick={() => { setCount(count + 1); onPick?.(count); }}>{count}</button>;
}
` });
    const made = await phoneComponent(join(project.dir, 'ui/Counter.tsx'), { root: project.dir, name: 'Counter', props: { start: 2 }, calls: ['onPick'], children: null });
    const code = made.files.get('src/component/ui/Counter.tsx') ?? '';
    assert.match(code, /from ["']\.\.\/\.\.\/capsule\/runtime\/react["']/);
    assert.doesNotMatch(code, /morph:capsule/);
    assert.match(code, /["']count["']/);
    const shown = made.files.get('src/shown.ts')!;
    assert.match(shown, /import \{ Counter as Component \} from '\.\/component\/ui\/Counter';/);
    assert.match(shown, /"start": 2,\n {4}"onPick": \(\) => \{\},/);
    assert.deepEqual(made.staying, []);
  });

  it('names what stays behind, by what the React file says, and the terminal prints it', async () => {
    const project = tempProject({ 'ui/Tally.tsx': `import { useState } from 'react';
let total = 0;
export function Tally() {
  const picked = useState(0);
  const [on, setOn] = useState(false);
  return <button onClick={() => { total += 1; picked[1](total); setOn(!on); }}>{picked[0]} {String(on)}</button>;
}
` });
    ends.push(project.remove);
    const made = await phoneComponent(join(project.dir, 'ui/Tally.tsx'), { root: project.dir, name: 'Tally', props: {}, calls: [], children: null });
    assert.equal(made.staying.length, 2, made.staying.join('\n'));
    assert.match(made.staying[0] ?? '', /^ui\/Tally\.tsx total does not travel: it is a variable of the file/);
    assert.match(made.staying[1] ?? '', /^What useState gives is not taken apart/);
    const app = { folder: 'phone', written: ['src/shown.ts'], kept: [], install: false };
    for (const first of [true, false]) for (const line of made.staying) assert.ok(phoneLines('phone', made, app, first).includes(`    ${line}`));
    assert.deepEqual(phoneLines('phone', made, { ...app, written: [] }, false), [], 'nothing is said twice');
  });

  it('is named as its file exports it', () => {
    const given = { from: './component/A', props: {}, calls: [], resets: [], boxes: [] };
    assert.match(shownFile({ ...given, name: 'A', exported: 'default' }), /import \{ default as Component \} from/);
    assert.match(shownFile({ ...given, name: 'Component', exported: 'Component' }), /import \{ Component \} from/);
  });
});
