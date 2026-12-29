import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileFile } from '../../src/pipeline.js';
import { render, type NativeElement, type RenderOptions, type Screen } from '../../src/native-check/render/index.js';
import type { TargetResult } from '../../src/types.js';
import { PACKAGE_ROOT, tempProject } from '../helpers.js';
import { toNative } from '../native-helpers.js';

/** An app of the libraries tests: one file, or several, converted and run as a person would run it. */
export type Files = string | Record<string, string>;

const FIXTURES = join(PACKAGE_ROOT, 'tests/fixtures/shadcn');
/** shadcn/ui's own components, as its command line writes them. */
export const SHADCN: Record<string, string> = Object.fromEntries([
  ...['ui', 'hooks'].flatMap((folder) => readdirSync(join(FIXTURES, folder)).map((name) => [`${folder}/${name}`, readFileSync(join(FIXTURES, folder, name), 'utf8')])),
  ['tsconfig.json', readFileSync(join(FIXTURES, 'tsconfig.json'), 'utf8')],
]);

const filesOf = (app: Files): Record<string, string> => (typeof app === 'string' ? { 'App.tsx': app } : app);

export interface Ran extends Screen {
  /** what the conversion said, as `severity line message` */
  said: string[];
  code: (path: string) => string;
}

export async function run(app: Files, options: RenderOptions = {}): Promise<Ran> {
  const { files, diagnostics, text } = await toNative(filesOf(app), 'App.tsx', { webViews: false });
  const screen = await render(files, { entry: 'App.tsx', component: 'App', ...options });
  return Object.assign(screen, { said: lines(diagnostics), code: text });
}

/** The messages alone, for what does not run or is not to run. */
export async function said(app: Files): Promise<string[]> {
  return lines((await toNative(filesOf(app), 'App.tsx', { webViews: false })).diagnostics);
}

/** The conversion as a person gets it, with every check on. */
export async function checked(app: Files, options: { ownBuild?: boolean } = {}): Promise<TargetResult> {
  const project = tempProject(filesOf(app));
  const before = process.env.MORPH_NATIVE;
  process.env.MORPH_NATIVE = 'next';
  try {
    const { targets } = await compileFile(project.file('App.tsx'), { targets: ['react-native'], ...options });
    const [only] = targets;
    if (!only) throw new Error('no React Native result');
    return only;
  } finally {
    if (before === undefined) delete process.env.MORPH_NATIVE;
    else process.env.MORPH_NATIVE = before;
    project.remove();
  }
}

export const lines = (diagnostics: TargetResult['diagnostics']): string[] => diagnostics.map((d) => `${d.severity} ${d.line ?? '-'} ${d.message}`);

/** The style the words of an element are drawn in: that of the innermost Text around them, with what it takes from those around it. */
export function wordStyle(screen: Screen, words: string): Record<string, unknown> {
  let found: Record<string, unknown> | null = null;
  const walk = (element: NativeElement, around: Record<string, unknown>): void => {
    const style = element.type === 'Text' ? { ...around, ...element.style } : around;
    for (const child of element.children) {
      if (typeof child !== 'string') walk(child, style);
      else if (child === words) found = style;
    }
  };
  for (const element of screen.tree()) walk(element, {});
  if (!found) throw new Error(`no words "${words}" in\n${screen.print()}`);
  return found;
}
