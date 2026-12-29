// Writes src/targets/native/libraries/names.generated.ts: the names lucide-react-native has, so that an icon only the web
// package has is told about and not printed as an import of nothing.
//
//   MORPH_NATIVE_KIT=<folder with it in node_modules> node scripts/native-names.mjs
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TO = join(ROOT, 'src', 'targets', 'native', 'libraries', 'names.generated.ts');

/** The names a package's types export. */
export function lucideNames(kit) {
  const types = join(kit, 'node_modules', 'lucide-react-native', 'dist', 'types', 'lucide-react-native.d.ts');
  if (!existsSync(types)) throw new Error(`no lucide-react-native in ${kit}`);
  const names = new Set();
  for (const [, list] of readFileSync(types, 'utf8').matchAll(/^export (?:type )?\{([^}]*)\}/gm)) for (const one of list.split(',')) names.add(one.trim().split(/\s+as\s+/).pop());
  names.delete('');
  return names;
}

/** One name for each icon: `HeartIcon` and `LucideHeart` follow from `Heart`. */
export function shortNames(names) {
  return [...names].filter((name) => !(/Icon$/.test(name) && names.has(name.replace(/Icon$/, ''))) && !(/^Lucide/.test(name) && names.has(name.replace(/^Lucide/, '')))).sort();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const kit = process.env.MORPH_NATIVE_KIT;
  if (!kit) throw new Error('set MORPH_NATIVE_KIT to a folder that has lucide-react-native in node_modules');
  const lines = [];
  for (const name of shortNames(lucideNames(kit))) {
    if (!lines.length || lines[lines.length - 1].length + name.length > 150) lines.push('');
    lines[lines.length - 1] += `${lines[lines.length - 1] ? ' ' : ''}${name}`;
  }
  writeFileSync(TO, `// Written by scripts/native-names.mjs from lucide-react-native. Do not edit: run the script.\nexport const LUCIDE_NAMES: ReadonlySet<string> = new Set(\n  (\n${lines.map((l, i) => `    '${l}${i < lines.length - 1 ? ' ' : ''}'`).join(' +\n')}\n  ).split(' '),\n);\n`);
  console.log(`wrote ${TO}`);
}
