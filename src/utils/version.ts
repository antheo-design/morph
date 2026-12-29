import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let version: string | null = null;

/** This package's version, from its own package.json (the first one up from this file named @antheo/morph). */
export function packageVersion(): string {
  return (version ??= read());
}

function read(): string {
  for (let dir = dirname(fileURLToPath(import.meta.url)); ; dir = dirname(dir)) {
    const file = join(dir, 'package.json');
    if (existsSync(file)) {
      try {
        const pkg: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        if (pkg && typeof pkg === 'object' && 'name' in pkg && pkg.name === '@antheo/morph' && 'version' in pkg && typeof pkg.version === 'string') return pkg.version;
      } catch {
        // a package.json that cannot be read is not this one
      }
    }
    if (dirname(dir) === dir) return '0.0.0';
  }
}
