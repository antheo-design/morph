import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { PACKAGE_ROOT } from '../helpers.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/**
 * Every component of shadcn/ui's registry, converted. The ones below the line have something with no native form and must
 * say so; all others must import nothing of the web and name nothing that their helpers do not give.
 */
const FIXTURES = join(PACKAGE_ROOT, 'tests/fixtures/shadcn');
const ALL: Record<string, string> = Object.fromEntries([
  ...['ui', 'hooks'].flatMap((folder) => readdirSync(join(FIXTURES, folder)).map((name) => [`${folder}/${name}`, readFileSync(join(FIXTURES, folder, name), 'utf8')])),
  ['tsconfig.json', readFileSync(join(FIXTURES, 'tsconfig.json'), 'utf8')],
]);

/** component to the package it must be told about */
const NO_FORM: Readonly<Record<string, string>> = { chart: 'recharts', combobox: '@base-ui/react', 'message-scroller': '@shadcn/react/message-scroller' };

test('each shadcn component takes its parts from the phone, or names the library that has none', needsKit, async () => {
  const wrong: string[] = [];
  for (const file of readdirSync(join(FIXTURES, 'ui'))) {
    const name = file.replace('.tsx', '');
    const result = await toNative(ALL, `ui/${file}`, { webViews: false });
    const absent = result.diagnostics.filter((d) => d.code === 'native-library' && d.severity === 'error').map((d) => d.message);
    const expected = NO_FORM[name];
    if (expected) {
      if (!absent.some((message) => message.includes(`"${expected}"`))) wrong.push(`${name}: ${expected} is not named`);
      continue;
    }
    if (absent.length) wrong.push(`${name}: ${absent[0]}`);
    const code = result.files.map((f) => f.contents).join('\n');
    const web = /from ['"](radix-ui|@radix-ui\/[\w-]+|lucide-react|cmdk|vaul|sonner|input-otp|next-themes|react-day-picker|react-resizable-panels)['"]/.exec(code);
    if (web) wrong.push(`${name}: still imports ${web[1]}`);
    const unbound = checkNative(result.files, { types: false }).findings.filter((f) => f.check === 'scope' && f.severity === 'error');
    if (unbound.length) wrong.push(`${name}: ${unbound[0]?.message}`);
  }
  assert.deepEqual(wrong, []);
});
