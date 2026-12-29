import { resolve } from 'node:path';
import ts from 'typescript';
import { currentCompile, fileStamp } from '../utils/freshness.js';

/** An absolute path with forward slashes, as the stores of this folder are keyed. */
export const pathKey = (p: string): string => resolve(p).replace(/\\/g, '/');

const isLibraryFile = (path: string): boolean => /\.d\.[cm]?ts$/.test(path) && path.includes('/node_modules/');

/**
 * What of a program's settings shows in a parsed declaration file: the module format its package.json gives it. The
 * language version only decides which letters a name may hold, and that has two answers: before ES2015, and since.
 */
export function parseVariant(language: ts.ScriptTarget | ts.CreateSourceFileOptions): string {
  const version = typeof language === 'object' ? language.languageVersion : language;
  const format = typeof language === 'object' ? (language.impliedNodeFormat ?? '') : '';
  return `${version >= ts.ScriptTarget.ES2015 ? 'es2015' : 'es5'}|${format}`;
}

interface Library {
  source: ts.SourceFile;
  stamp: string;
  /** the last conversion that used the file, and found it unchanged on disk */
  used: number;
}

/**
 * Parsed declaration files (TypeScript's own lib, React's types, the packages of the compiled project) for every
 * TypeScript program of the process: the type oracle on the React source, the Vue and Svelte checks and the Angular
 * compiler. Parsing them is most of what a program costs, and each used to keep, or throw away, copies of its own. Only
 * parsed files are shared. Every program keeps a checker of its own: a checker numbers types in the order it meets them,
 * and prints a union in that order, so one that has answered another target's questions prints other types.
 */
export class LibraryFiles {
  private readonly files = new Map<string, Library>();
  /** the characters of the files kept */
  private held = 0;
  /** the last conversion that made room */
  private trimmed = -1;

  /** `limit`: the characters of declaration text to keep, across conversions */
  constructor(private readonly limit: number) {}

  /** How many files are kept, for tests. */
  get size(): number {
    return this.files.size;
  }

  /**
   * Makes a compiler host take installed declaration files from the store. A file is read again when it changed on disk
   * since it was parsed (a package upgraded while the process lives), looked at once per conversion.
   */
  share<H extends ts.CompilerHost>(host: H): H {
    const getSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (name, language, onError, create) => {
      const path = pathKey(name);
      if (!isLibraryFile(path)) return getSourceFile(name, language, onError, create);
      const id = `${path}|${parseVariant(language)}`;
      const now = currentCompile();
      const hit = this.files.get(id);
      if (hit?.used === now) return hit.source;
      const stamp = fileStamp(path);
      if (hit && stamp === hit.stamp) {
        hit.used = now;
        return hit.source;
      }
      this.drop(id);
      const source = getSourceFile(name, language, onError, create);
      if (source && stamp !== null && stamp !== 'absent') {
        this.files.set(id, { source, stamp, used: now });
        this.held += source.text.length;
        if (this.held > this.limit && this.trimmed !== now) this.makeRoom(now);
      }
      return source;
    };
    return host;
  }

  /** Past the limit, drops the files of the conversions longest ago. The current one keeps what it uses. */
  private makeRoom(now: number): void {
    this.trimmed = now;
    for (const [id, file] of [...this.files].sort(([, a], [, b]) => a.used - b.used)) {
      if (this.held <= this.limit || file.used === now) return;
      this.drop(id);
    }
  }

  private drop(id: string): void {
    const file = this.files.get(id);
    if (!file) return;
    this.files.delete(id);
    this.held -= file.source.text.length;
  }
}

/**
 * The process's one store. Parsed, a file takes about sixteen bytes of memory for each character: this is some 250 MB,
 * enough for all four targets of a project with a few large libraries.
 */
const libraries = new LibraryFiles(16 * 2 ** 20);

/**
 * A compiler host over the project on disk, for a program that reads the React source itself: TypeScript's own, with the
 * parsed library files shared. `instead` holds the files that are read from it and not from the disk, by absolute path.
 */
export function sourceHost(options: ts.CompilerOptions, instead?: ReadonlyMap<string, string>): ts.CompilerHost {
  const host = libraries.share(ts.createCompilerHost(options, true));
  if (instead?.size) {
    const texts = new Map([...instead].map(([file, text]) => [pathKey(file), text]));
    const getSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (name, language, ...rest) => {
      const text = texts.get(pathKey(name));
      return text === undefined ? getSourceFile(name, language, ...rest) : ts.createSourceFile(name, text, language, true);
    };
    // one that is not on the disk at all is found by the files that import it
    const [fileExists, directoryExists] = [host.fileExists.bind(host), host.directoryExists?.bind(host)];
    host.fileExists = (name) => texts.has(pathKey(name)) || fileExists(name);
    if (directoryExists) host.directoryExists = (name) => directoryExists(name) || [...texts.keys()].some((file) => file.startsWith(`${pathKey(name)}/`));
  }
  return host;
}
