import { writeInside } from '../utils/fs-safe.js';
import type { MorphFile } from './file.js';

/**
 * What a .morph file holds as the files of a project, by path: the code as React, the style sheets, data and assets, and a
 * tsconfig.json with the import aliases.
 */
export function filesOf(morph: MorphFile, react: ReadonlyMap<string, string>): Map<string, string | Buffer> {
  return new Map<string, string | Buffer>([
    ...react,
    ...morph.others.map((o) => [o.path, o.text] as const),
    ...morph.assets.map((a) => [a.path, Buffer.from(a.bytes)] as const),
    ['tsconfig.json', tsconfigOf(morph)],
  ]);
}

/** Writes those files into a folder. The paths were checked when the file was opened, and `writeInside` refuses again whatever would land outside. */
export function unpackInto(dir: string, morph: MorphFile, react: ReadonlyMap<string, string>): void {
  for (const [path, contents] of filesOf(morph, react)) writeInside(dir, path, contents);
}

function tsconfigOf({ project }: MorphFile): string {
  const compilerOptions = {
    target: 'ES2022',
    module: 'ESNext',
    moduleResolution: 'Bundler',
    jsx: 'react-jsx',
    strict: true,
    noEmit: true,
    ...(project.lib ? { lib: project.lib } : {}),
    ...(project.paths.size ? { paths: Object.fromEntries([...project.paths].map(([alias, to]) => [alias, [`./${to}`]])) } : {}),
  };
  return `${JSON.stringify({ compilerOptions }, null, 2)}\n`;
}
