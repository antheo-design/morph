import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import vm from 'node:vm';
import { compileFile } from '../src/pipeline.js';
import type { Diagnostic, EmittedFile } from '../src/types.js';
import { PACKAGE_ROOT, tempProject } from './helpers.js';

/**
 * Runs a helper of native-runtime/ in Node and returns its exports. `packages` stands in for what it imports from
 * React Native or Expo; an import with no stand-in throws, so a test cannot pass by accident on an empty module.
 */
export async function loadNativeHelper<T extends object>(piece: string, packages: Record<string, unknown> = {}): Promise<T> {
  const result = await build({ entryPoints: [join(PACKAGE_ROOT, 'native-runtime', piece)], bundle: true, write: false, format: 'cjs', platform: 'neutral', packages: 'external', jsx: 'automatic', logLevel: 'silent' });
  const code = result.outputFiles[0]?.text ?? '';
  const own = createRequire(join(PACKAGE_ROOT, 'package.json'));
  const module = { exports: {} as T };
  const load = (name: string): unknown => {
    if (name in packages) return packages[name];
    if (name === 'react' || name === 'react/jsx-runtime') return own(name);
    throw new Error(`${piece} imports ${name}: give the test a stand-in for it`);
  };
  vm.runInThisContext(`(function (module, exports, require) {${code}\n})`, { filename: `native-runtime/${piece}.js` })(module, module.exports, load);
  return module.exports;
}

/**
 * Converts files to React Native with the native writer; `entry` is the first file unless named. `webViews: false` is for a
 * test of what the writer itself says of a component it cannot write.
 */
export async function toNative(files: Record<string, string>, entry = Object.keys(files)[0] ?? '', options: { webViews?: boolean; validate?: boolean } = {}): Promise<{ files: EmittedFile[]; diagnostics: Diagnostic[]; text: (path: string) => string }> {
  const project = tempProject(files);
  const before = process.env.MORPH_NATIVE;
  process.env.MORPH_NATIVE = 'next';
  try {
    const result = await compileFile(project.file(entry), { targets: ['react-native'], validate: false, ...options });
    const target = result.targets[0];
    if (!target) throw new Error('no React Native result');
    const text = (path: string): string => {
      const file = target.files.find((f) => f.path === path);
      if (!file) throw new Error(`no ${path} in the output (${target.files.map((f) => f.path).join(', ')})`);
      return file.contents;
    };
    return { files: target.files, diagnostics: target.diagnostics, text };
  } finally {
    if (before === undefined) delete process.env.MORPH_NATIVE;
    else process.env.MORPH_NATIVE = before;
    project.remove();
  }
}
