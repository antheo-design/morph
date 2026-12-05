import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

type Out = TargetResult & { text: string };

/** Compiles one file to Vue, Svelte and Angular; every target must validate and type-check, with no map-statement. */
async function compileAll(name: string, code: string): Promise<Record<'vue' | 'svelte' | 'angular', Out>> {
  const p = tempProject({ [name]: code });
  try {
    const r = await compile(p.file(name), { targets: ['vue', 'svelte', 'angular'] });
    const out: Partial<Record<'vue' | 'svelte' | 'angular', Out>> = {};
    for (const tr of r.targets) {
      const codes = tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n');
      assert.ok(tr.validated, `${tr.target}: ${codes}`);
      assertAllCompile(tr.target, tr.files);
      assert.ok(!tr.diagnostics.some((d) => d.code === 'type-error' || d.code === 'map-statement' || d.code === 'loop-mutation'), `${tr.target}: ${codes}`);
      const text = tr.files.map((f) => f.contents).join('\n').replace(/\s+/g, ' ');
      if (tr.target === 'vue' || tr.target === 'svelte' || tr.target === 'angular') out[tr.target] = { ...tr, text };
    }
    const { vue, svelte, angular } = out;
    assert.ok(vue && svelte && angular);
    return { vue, svelte, angular };
  } finally {
    p.remove();
  }
}

test('map statements: row locals, a skipped row and a row value built by statements', async () => {
  const r = await compileAll(
    'Gallery.tsx',
    [
      'interface Photo { id: string; label: string; visible: boolean; grayscale?: number; blur?: number }',
      'export function Gallery({ photos }: { photos: Photo[] }) {',
      '  return (',
      '    <ul>',
      '      {photos.map((photo, i) => {',
      '        if (!photo.visible) return null;',
      '        const title = `${i + 1}. ${photo.label}`;',
      '        const parts: string[] = [];',
      '        if ((photo.grayscale ?? 0) > 0) parts.push(`grayscale(${photo.grayscale})`);',
      '        if ((photo.blur ?? 0) > 0) parts.push(`blur(${photo.blur}px)`);',
      '        const filter = parts.length ? parts.join(" ") : undefined;',
      '        return <li key={photo.id} title={title} style={{ filter }}>{title}</li>;',
      '      })}',
      '    </ul>',
      '  );',
      '}',
      '',
    ].join('\n'),
  );
  // the statements building `parts` are one function of the component, typed from React's source
  assert.match(r.vue.text, /function partsOf\(photo: Photo\) \{ const parts: string\[\] = \[\]; if \(\(photo\.grayscale \?\? 0\) > 0\) parts\.push\(`grayscale\(\$\{photo\.grayscale\}\)`\); if \(\(photo\.blur \?\? 0\) > 0\) parts\.push\(`blur\(\$\{photo\.blur\}px\)`\); return parts; \}/);
  assert.match(r.svelte.text, /function partsOf\(photo: Photo\) \{ const parts: string\[\] = \[\];/);
  assert.match(r.angular.text, /partsOf = \(photo: Photo\) => \{ const parts: string\[\] = \[\];/);
  // Vue: the rows are computed in script, each local once per row, carrying what the markup reads; the skip is a condition on the row
  assert.match(r.vue.text, /const title = `\$\{i \+ 1\}\. \$\{photo\.label\}`; const parts = partsOf\(photo\); const filter = parts\.length \? parts\.join\(' '\) : undefined; return \{ photo, title, filter, \};/);
  assert.match(r.vue.text, /<template v-for="row in rowRows" :key="row\.photo\.id"> <li v-if="!!row\.photo\.visible" :title="row\.title"/);
  // Svelte: {@const} per row; Angular: @let per row
  assert.match(r.svelte.text, /\{#each photos as photo, i \(photo\.id\)\}\{@const title = `\$\{i \+ 1\}\. \$\{photo\.label\}`\}\{@const parts = partsOf\(photo\)\}\{@const filter = parts\.length \? parts\.join\(["'] ["']\) : undefined\}\{#if !\(!photo\.visible\)\}/);
  assert.match(r.angular.text, /@let parts = partsOf\(photo\); @let filter = parts\.length \? parts\.join\(["'] ["']\) : undefined; @if \(!!?\(?!?photo\.visible\)?\) \{/);
});

test('map statements: a destructured item, filter().map(), an early return of other markup and a value after it', async () => {
  const r = await compileAll(
    'Notes.tsx',
    [
      'interface Entry { id: string; label: string; done: boolean; meta?: { note: string } }',
      'export function Notes({ entries }: { entries: Entry[] }) {',
      '  return (',
      '    <ol>',
      '      {entries.filter((e) => !e.done).map(({ id, label, meta }) => {',
      '        if (!meta) return <li key={id}>{label}</li>;',
      '        const note = meta.note.trim();',
      '        return <li key={id}>{label}: {note}</li>;',
      '      })}',
      '    </ol>',
      '  );',
      '}',
      '',
    ].join('\n'),
  );
  // the value after `if (!meta) return …` is computed only for the rows that get there, narrowed as in React
  assert.match(r.vue.text, /const note = !meta \? undefined! : meta\.note\.trim\(\);/);
  assert.match(r.svelte.text, /\{#each entries\.filter\(\(?e\)? => !e\.done\) as \{ id, label, meta \} \(id\)\}\{@const note = !meta \? undefined! : meta\.note\.trim\(\)\}\{#if !meta\}\{#key id\}<li>\{label\}<\/li>\{\/key\}\{:else\}<li>\{label\}: \{note\}<\/li>\{\/if\}\{\/each\}/);
  // Angular declares it inside the one branch that reads it, where the template narrows `meta`: no guard is left
  // (M5: `{label}: {note}` keeps React's text nodes, each interpolation in its own ng-container)
  assert.match(r.angular.text, /@if \(!meta\) \{ @for \(_key of \[id\]; track _key\) \{ <li>\{\{ label \}\}<\/li> \} \} @else \{@let note = meta\.note\.trim\(\); <li><ng-container>\{\{ label \}\}<\/ng-container>: <ng-container>\{\{ note \}\}<\/ng-container><\/li> \}/);
});

test('map statements: nested maps with their own locals, Array.from and Object.entries', async () => {
  const r = await compileAll(
    'Board.tsx',
    [
      'interface Lane { id: string; cards: { id: string; title: string }[] }',
      'export function Board({ lanes, count, scores }: { lanes: Lane[]; count: number; scores: Record<string, number> }) {',
      '  return (',
      '    <div>',
      '      {lanes.map((lane) => {',
      '        const total = lane.cards.length;',
      '        return (',
      '          <section key={lane.id} data-total={total}>',
      '            {lane.cards.map((card, j) => {',
      '              const label = `${card.title} (${j + 1}/${total})`;',
      '              return <p key={card.id}>{label}</p>;',
      '            })}',
      '          </section>',
      '        );',
      '      })}',
      '      {Array.from({ length: count }, (_, i) => {',
      '        const on = i % 2 === 0;',
      '        return <i key={i} data-on={on} />;',
      '      })}',
      '      {Object.entries(scores).map(([name, score]) => {',
      '        let level = "low";',
      '        if (score > 10) level = "high";',
      '        else if (score > 5) level = "mid";',
      '        return <b key={name} data-level={level}>{name}</b>;',
      '      })}',
      '    </div>',
      '  );',
      '}',
      '',
    ].join('\n'),
  );
  // the inner rows read the outer row's value
  assert.match(r.svelte.text, /\{#each lanes as lane \(lane\.id\)\}\{@const total = lane\.cards\.length\}<section data-total=\{total\} ?>\{#each lane\.cards as card, j \(card\.id\)\}\{@const label = `\$\{card\.title\} \(\$\{j \+ 1\}\/\$\{total\}\)`\}/);
  assert.match(r.angular.text, /@for \(lane of lanes\(\); track lane\.id\) \{ @let total = lane\.cards\.length;/);
  assert.match(r.vue.text, /function pRows\(lane: /);
  // a value assigned in branches is one helper taking the row's names
  assert.match(r.vue.text, /function levelOf\(score: number\) \{ let level = 'low'; if \(score > 10\) level = 'high'; else if \(score > 5\) level = 'mid'; return level; \}/);
  assert.match(r.svelte.text, /\{#each Object\.entries\(scores\) as \[name, score\] \(name\)\}\{@const level = levelOf\(score\)\}/);
  assert.match(r.angular.text, /@let level = levelOf\(score\);/);
  assert.match(r.svelte.text, /\{#each Array\.from\(\{ length: count \}\) as _, i \(i\)\}\{@const on = i % 2 === 0\}/);
});

test('map statements: a running counter across rows becomes each row position; a cache filled by rendering is reported', async () => {
  const p = tempProject({
    'Counter.tsx': [
      'import { useRef } from "react";',
      'export function Counter({ groups }: { groups: { name: string; rows: string[] }[] }) {',
      '  const seen = useRef(new Map<string, number>());',
      '  let index = -1;',
      '  return (',
      '    <div>',
      '      {groups.map((g) => (',
      '        <ul key={g.name}>',
      '          {g.rows.map((row) => {',
      '            index += 1;',
      '            const at = index;',
      '            return <li key={row} data-index={at}>{row}</li>;',
      '          })}',
      '        </ul>',
      '      ))}',
      '      {groups.map((g) => {',
      '        seen.current.set(g.name, g.rows.length);',
      '        return <p key={g.name}>{g.name}</p>;',
      '      })}',
      '    </div>',
      '  );',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Counter.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    for (const tr of r.targets) {
      const mutations = tr.diagnostics.filter((d) => d.code === 'loop-mutation');
      // the running index is a pure function of the data: the rows of the earlier groups plus the row's own position
      assert.equal(mutations.length, 1, `${tr.target}: ${tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | ')}`);
      assert.ok(mutations.some((d) => /changes seen while rendering each row/.test(d.message)));
      assert.equal(tr.status, 'unsupported');
      const text = tr.files.map((f) => f.contents).join('\n').replace(/\s+/g, ' ');
      if (tr.target !== 'angular') assert.match(text, /indexStarts = .*groups\.map\(\(_: unknown, at: number\) =>\s*groups\.slice\(0, at\)\.reduce\(\(sum: number, each\) => sum \+ each\.rows\.length, 0\)/);
      if (tr.target === 'svelte') assert.match(text, /\{@const index = 0 \+ indexStarts\[groupIndex\]! \+ rowIndex\}\{@const at = index\}/);
    }
  } finally {
    p.remove();
  }
});
