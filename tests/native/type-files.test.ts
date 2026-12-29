import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { checked, lines, run } from './library-app.js';

/** A file that is only asked for its types runs nowhere: what else is in it is no part of the app. */

const DB = `
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
export const db = new PrismaClient({ log: readFileSync('log') });
/** A post, as the pages get it. */
export type Post = { id: string; title: string; by: Author };
interface Author { name: string }
export async function getPosts(): Promise<Post[]> { return db.post.findMany(); }
document.title = 'posts';
`;

test('a file of the server that is only asked for a type gives the type and nothing else', needsKit, async () => {
  const app = {
    'App.tsx': `
import type { Post } from './db';
export function App({ posts = [{ id: '1', title: 'Rain', by: { name: 'Mara' } }] }: { posts?: Post[] }) {
  return <ul>{posts.map((post) => <li key={post.id}>{post.title} by {post.by.name}</li>)}</ul>;
}`,
    'db.ts': DB,
  };
  const screen = await run(app);
  assert.match(screen.text(), /Rain by Mara/);
  const db = screen.code('db.ts');
  assert.ok(!/prisma|readFileSync|document|getPosts/i.test(db), db);
  assert.match(db, /type Post =/);
  assert.match(db, /interface Author/);
  assert.deepEqual(screen.said, []);
  await screen.unmount();
  assert.equal((await checked(app)).status, 'clean');
});

test('a type is asked for without saying so, in place, and through a list of files', needsKit, async () => {
  const app = {
    'App.tsx': `
import { Post, Size } from './all';
export function App() {
  const post: Post = { id: '1', title: 'Rain', by: { name: 'Mara' } };
  const size: Size = 'big';
  const other: import('./deep').Deep = { deep: true };
  return <p>{post.title} {size} {String(other.deep)}</p>;
}`,
    'all.ts': `export * from './db';\nexport { sizes, type Size } from './sizes';\n`,
    'db.ts': DB,
    'sizes.ts': `const all = ['small', 'big'] as const;\nexport const sizes = all;\nexport type Size = (typeof all)[number];\nexport const page = window.document.body;\n`,
    'deep.ts': `import { page } from './sizes';\nexport interface Deep { deep: boolean }\nexport const it = page.querySelector('i');\n`,
  };
  const screen = await run(app);
  assert.match(screen.text(), /Rain big true/);
  assert.match(screen.code('sizes.ts'), /const all =/);
  assert.ok(!/document|page/.test(screen.code('sizes.ts') + screen.code('deep.ts')), screen.code('sizes.ts') + screen.code('deep.ts'));
  await screen.unmount();
  const result = await checked(app);
  assert.equal(result.status, 'clean', lines(result.diagnostics).join('\n'));
});

test('a file that gives both a value and a type stays whole', needsKit, async () => {
  const screen = await run({
    'App.tsx': `
import { sizes, type Size } from './sizes';
export function App({ size = 'big' }: { size?: Size }) { return <p>{sizes.indexOf(size)} of {sizes.length}</p>; }`,
    'sizes.ts': `export type Size = 'small' | 'big';\nexport const sizes: Size[] = ['small', 'big'];\nconsole.log('it runs');\n`,
  });
  assert.match(screen.text(), /1 of 2/);
  assert.match(screen.code('sizes.ts'), /it runs/);
  await screen.unmount();
});

test('types are kept on their lines, so that what is said of them points at the source', needsKit, async () => {
  const { text } = await toNative({ 'App.tsx': `import type { Post } from './db';\nexport function App({ post }: { post: Post }) { return <p>{post.title}</p>; }`, 'db.ts': DB }, 'App.tsx', { webViews: false });
  assert.ok(text('db.ts').includes('A post, as the pages get it.'), text('db.ts'));
});
