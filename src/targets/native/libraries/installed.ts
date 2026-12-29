import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const read = new Map<string, string>();

/** Whether the version of a package that a file of the project gets has a name in it, as its types say; false when it is not installed. */
export function hasName(file: string, from: string, name: string): boolean {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    const root = join(dir, 'node_modules', from);
    if (existsSync(join(root, 'package.json'))) return new RegExp(`\\b${name}\\b`).test(typesOf(root));
    if (dirname(dir) === dir) return false;
  }
}

function typesOf(root: string): string {
  const known = read.get(root);
  if (known !== undefined) return known;
  let text = '';
  try {
    const { types, typings } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { types?: unknown; typings?: unknown };
    const at = types ?? typings;
    if (typeof at === 'string') text = readFileSync(join(root, at), 'utf8');
  } catch {
    // a package that cannot be read says nothing of its names
  }
  read.set(root, text);
  return text;
}
