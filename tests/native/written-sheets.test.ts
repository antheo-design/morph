import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileFile } from '../../src/pipeline.js';
import { needsKit } from '../native.js';
import { tempProject } from '../helpers.js';
import { checked, lines, run } from './library-app.js';

/** Style sheets in Sass and Less, which the project's own compiler makes plain. A small one stands in for each here. */

const pack = (name: string, code: string): Record<string, string> => ({ [`node_modules/${name}/package.json`]: JSON.stringify({ name, version: '1.0.0', main: './index.js' }), [`node_modules/${name}/index.js`]: code });
/** Reads `$name: value;` and one level of `&`, and is told where to look. */
const PLAIN = `const plain = (code, mark) => {
  const held = Object.fromEntries([...code.matchAll(new RegExp('\\\\' + mark + '([\\\\w-]+):\\\\s*([^;]+);', 'g'))].map((m) => [m[1], m[2]]));
  return code.replace(new RegExp('\\\\' + mark + '[\\\\w-]+:[^;]+;', 'g'), '').replace(new RegExp('\\\\' + mark + '([\\\\w-]+)', 'g'), (_, name) => held[name])
    .replace(/(\\.[\\w-]+)\\s*\\{([^{}]*)&([\\w-]+)\\s*\\{([^{}]*)\\}([^{}]*)\\}/g, '$1 {$2$5} $1$3 {$4}');
};
`;
const SASS = pack('sass', `${PLAIN}exports.compileString = (code, { syntax, loadPaths }) => { if (syntax !== 'scss' || !loadPaths.length) throw new Error('no'); if (code.includes('@broken')) throw new Error('expected "{".\\n  at line 1'); return { css: plain(code, '$') }; };`);
const LESS = pack('less', `${PLAIN}exports.render = (code, options, done) => done(null, { css: plain(code, '@') });`);

const APP = (ending: string): string => `
import styles from './card.module.${ending}';
import './page.${ending}';
export function App() { return <section className={styles.card}><p className={styles['card-title']}>title</p><p className="note">note</p></section>; }`;
const CARD = (mark: string): string => `${mark}ink: #010203;\n.card { padding: 12px; &-title { color: ${mark}ink; font-weight: 700; } }\n`;
const app = (ending: string, more: Record<string, string>, mark = '$'): Record<string, string> => ({ 'App.tsx': APP(ending), [`card.module.${ending}`]: CARD(mark), [`page.${ending}`]: '.note { font-size: 20px }\n', ...more });

test('Sass and Less, in modules and for the whole page, are read as the project compiles them', needsKit, async () => {
  for (const [ending, more, mark] of [['scss', SASS, '$'], ['less', LESS, '@']] as const) {
    const screen = await run(app(ending, more, mark));
    assert.deepEqual(screen.said, []);
    const look = (text: string): Record<string, unknown> => screen.get({ type: 'Text', text }).style;
    assert.deepEqual([look('title').color, look('title').fontWeight, look('note').fontSize], ['#010203', '700', 20]);
    await screen.unmount();
    const result = await checked(app(ending, more, mark));
    assert.equal(result.status, 'clean', lines(result.diagnostics).join('\n'));
  }
});

test('one that cannot be read is said to be, and the component still works', needsKit, async () => {
  const messages = async (files: Record<string, string>): Promise<string[]> => {
    const screen = await run(files);
    assert.match(screen.text(), /title[\s\S]*note/);
    await screen.unmount();
    return screen.said.filter((one) => one.includes('are not known'));
  };
  const absent = await messages(app('scss', {}));
  assert.equal(absent.length, 2);
  assert.match(absent.join(), /`sass` is not installed in the project/);
  const broken = await messages({ ...app('scss', SASS), 'page.scss': '@broken' });
  assert.equal(broken.length, 1);
  assert.match(broken[0] ?? '', /page\.scss are not known: expected "\{"\./);
});

test('the web targets get the sheet that was compiled, and as it was written where it could not be', async () => {
  for (const [more, wanted] of [[SASS, /\.card-title \{\s*color: #010203/], [{}, /&-title \{ color: \$ink/]] as const) {
    const project = tempProject(app('scss', more));
    try {
      const { targets } = await compileFile(project.file('App.tsx'), { targets: ['vue'], validate: false });
      const all = targets[0]?.files.map((file) => file.contents).join('\n') ?? '';
      assert.match(all, wanted);
    } finally {
      project.remove();
    }
  }
});
