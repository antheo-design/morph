import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { errorMessage } from '../utils/errors.js';

/**
 * Style sheets in a language of their own. A project that writes Sass or Less has the compiler of it, which its bundler
 * runs; the same one is asked here, and what it gives is a plain sheet from then on.
 */

const WRITTEN = /\.(?:scss|sass|less)$/;

/** Whether a path, or an import of one, is a style sheet. */
export const isSheet = (path: string): boolean => path.endsWith('.css') || WRITTEN.test(path);
/** Whether a sheet gives its classes to the file that imports it. */
export const isCssModule = (path: string): boolean => /\.module\.(?:css|scss|sass|less)$/.test(path);
/** The name a sheet has once it is plain CSS. */
export const plainName = (path: string): string => path.replace(WRITTEN, '.css');

interface Sass {
  compileString: (code: string, options: object) => { css: string };
}
interface Less {
  render: (code: string, options: object, done: (error: unknown, out?: { css: string }) => void) => void;
}

/** The CSS of a sheet; `why` when it cannot be had, and then the classes in it are not known. */
export function plainSheet(file: string, code: string, root: string): { css: string } | { why: string } {
  if (!WRITTEN.test(file)) return { css: code };
  const own = createRequire(join(root, 'package.json'));
  const load = <T>(names: readonly string[]): T | null => {
    for (const name of names) {
      try {
        return own(name) as T;
      } catch (error) {
        if ((error as { code?: unknown }).code !== 'MODULE_NOT_FOUND') throw error;
      }
    }
    return null;
  };
  const paths = [dirname(file), join(root, 'node_modules'), root, join(root, 'src')];
  try {
    if (file.endsWith('.less')) {
      const less = load<Less>(['less']);
      if (!less) return { why: 'it is written in Less, and `less` is not installed in the project' };
      let made: { css: string } | { why: string } = { why: 'Less gives its answer later than it is asked' };
      // asked this way it answers before it returns
      less.render(code, { filename: file, paths, syncImport: true, javascriptEnabled: false }, (error, out) => {
        made = out ? { css: out.css } : { why: firstLine(error) };
      });
      return made;
    }
    const sass = load<Sass>(['sass', 'sass-embedded']);
    if (!sass) return { why: 'it is written in Sass, and `sass` is not installed in the project' };
    const { css } = sass.compileString(code, {
      syntax: file.endsWith('.sass') ? 'indented' : 'scss', loadPaths: paths, style: 'expanded', charset: false, quietDeps: true, logger: { warn: () => undefined, debug: () => undefined },
      // the way of webpack to name a package
      importers: [{ findFileUrl: (url: string) => (url.startsWith('~') ? new URL(url.slice(1), `file:///${join(root, 'node_modules').replaceAll('\\', '/').replace(/^\//, '')}/`) : null) }],
    });
    return { css };
  } catch (error) {
    return { why: firstLine(error) };
  }
}

const firstLine = (error: unknown): string => (error instanceof Error ? errorMessage(error) : String((error as { message?: unknown } | null)?.message ?? error)).split('\n')[0] ?? '';
