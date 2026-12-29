import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readArgs } from '../../src/cli/args.js';
import { commandHelp, generalHelp } from '../../src/cli/help.js';
import { commandNames, OPTIONS, specOf, takersOf, type Flag } from '../../src/cli/table.js';
import { lettersApart, nearest, wrapped } from '../../src/cli/words.js';
import { PACKAGE_ROOT } from '../helpers.js';

const flags = Object.keys(OPTIONS) as Flag[];

/** What someone would type, with quotes as a shell takes them. */
const typed = (line: string): string[] => [...line.matchAll(/'([^']*)'|"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);

test('every option belongs to a command, and every command says what it is, takes and gives back', () => {
  for (const flag of flags) assert.ok(takersOf(flag).length, `--${flag} is taken by a command`);
  const general = generalHelp('1.2.3');
  for (const name of commandNames) {
    assert.match(general, new RegExp(`^  ${name} `, 'm'));
    const help = commandHelp(name);
    for (const flag of Object.keys(specOf(name).takes)) assert.match(help, new RegExp(`^  --${flag}\\b`, 'm'), `${name} --help names --${flag}`);
    assert.doesNotMatch(help, /undefined|\.\.$/m);
    for (const line of help.split('\n')) assert.ok(line.length <= 124, `a line of ${name} --help is ${line.length} wide: ${line}`);
    // an option with no words of its own has them from the command
    for (const [flag, own] of Object.entries(specOf(name).takes)) assert.ok(typeof own === 'string' || OPTIONS[flag as Flag].help, `${name} --${flag} is explained`);
  }
});

test('the examples of the help, and every command the docs show, are taken as they are written', () => {
  for (const name of commandNames) for (const example of specOf(name).examples) assert.equal(readArgs([name, ...typed(example)]).kind, 'run', `${name} ${example}`);
  const docs = ['README.md', 'SKILL.md', ...readdirSync(join(PACKAGE_ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];
  let seen = 0;
  for (const doc of docs) {
    const text = readFileSync(join(PACKAGE_ROOT, doc), 'utf8').replace(/\r\n/g, '\n').replace(/\\\n\s*/g, ' ');
    for (const [, line] of text.matchAll(/npx antheo-morph ([^\n`]+)/g)) {
      const command = line!.replace(/\s+#.*$/, '').replace(/\s+\(.*$/, '');
      const asked = readArgs(typed(command));
      assert.equal(asked.kind, 'run', `${doc}: ${command}`);
      seen++;
    }
  }
  assert.ok(seen > 25, `${seen} commands were found in the docs`);
});

test('what was typed becomes a command, its file and its options', () => {
  assert.deepEqual(readArgs(['convert', 'a.tsx', '--target=vue,svelte', '--json']), { kind: 'run', command: 'convert', input: 'a.tsx', others: [], values: { target: 'vue,svelte', json: true } });
  assert.deepEqual(readArgs(['gate', 'a.tsx', '--candidate', 'b.vue', '--candidate', 'c.vue', '--target', 'vue']), { kind: 'run', command: 'gate', input: 'a.tsx', others: [], values: { candidate: ['b.vue', 'c.vue'], target: 'vue' } });
  assert.deepEqual(readArgs(['prove', 'a.tsx', 'b.vue', 'c.vue']), { kind: 'run', command: 'prove', input: 'a.tsx', others: ['b.vue', 'c.vue'], values: {} });
  assert.deepEqual(readArgs(['mcp']), { kind: 'run', command: 'mcp', input: '', others: [], values: {} });
  assert.deepEqual([readArgs([]), readArgs(['-h']), readArgs(['help', 'live']), readArgs(['live', '--help']), readArgs(['-v'])], [
    { kind: 'help', of: null, asked: false },
    { kind: 'help', of: null, asked: true },
    { kind: 'help', of: 'live', asked: true },
    { kind: 'help', of: 'live', asked: true },
    { kind: 'version' },
  ]);
});

test('what cannot be meant is refused with words that help', () => {
  const said = (line: string, message: RegExp): void => assert.throws(() => readArgs(typed(line)), message, line);
  said('batch', /batch needs a folder: antheo-morph batch <folder>/);
  said('convert a.tsx b.tsx', /convert takes one file at a time, and "b\.tsx" is another\. batch converts a whole folder/);
  said('mcp a.tsx', /mcp takes no file/);
  said('convert a.tsx --json=yes', /--json takes no value/);
  said('convert a.tsx --provider openai', /--provider does something in convert only together with --ai/);
  said('convert a.tsx --port 80', /--port applies to live, not convert/);
  said('gate a.tsx --target vue', /gate needs --candidate <file>/);
  said('convert a.tsx -z', /Unknown option -z\. "antheo-morph convert --help" lists/);
  said('frobnicate', /There is no command "frobnicate"\. The commands are convert, /);
});

test('the nearest word is only given when it is near', () => {
  assert.equal(lettersApart('taget', 'target'), 1);
  assert.equal(lettersApart('veu', 'vue'), 1);
  const names = ['vue', 'svelte', 'angular', 'react-native'];
  assert.deepEqual(['veu', 'RN', 'ng', 'sveltekit', 'angluar', 'react', 'solid', 'x'].map((w) => nearest(w, names)), ['vue', 'react-native', 'angular', 'svelte', 'angular', 'react-native', null, null]);
});

test('text is wrapped between words and keeps every one of them', () => {
  const text = 'one two three four five six';
  assert.equal(wrapped(text, 9, '  '), 'one two\n  three\n  four five\n  six');
  assert.equal(wrapped(text, 9, '  ').split(/\s+/).join(' '), text);
});
