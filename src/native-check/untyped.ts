import type { Diagnostic, EmittedFile } from '../types.js';
import type { Project } from '../analyzer/deps.js';
import { typecheckReact } from '../typecheck/react.js';

/** A file of the source, by the name it has in the output's folder. */
interface Written {
  rel: string;
  code: string;
  css?: boolean;
  data?: boolean;
}

const JAVASCRIPT = /\.[mc]?jsx?$/;
/** The errors for a value that has no type where one has to be written: `Parameter 'e' implicitly has an 'any' type`. */
const NO_TYPE = /^TS70\d\d: /;

/**
 * What TypeScript misses in a file that was written in JavaScript. Its output is JavaScript in a .tsx file: that nobody
 * wrote a type there is no fault of it, and neither is what TypeScript says of the source in the same words when it is
 * read as strictly (`useState(null)` that is given a list later). A project in TypeScript that is not checked strictly
 * leaves out types as well, and is told so only where the source has the same place. These become one note for each file; anything else it
 * finds is new in the output and stays.
 */
export function settleUntyped(found: readonly Diagnostic[], nodes: readonly Written[], project: Project): Diagnostic[] {
  const bare = (path: string): string => path.replace(/\\/g, '/').replace(/\.[^./]+$/, '');
  const javascript = new Set(nodes.filter((n) => JAVASCRIPT.test(n.rel)).map((n) => bare(n.rel)));
  const own = new Set(nodes.map((n) => bare(n.rel)));
  const wordsOf = (d: Diagnostic): string => firstLine(d.message).replace(/^\S+: (?:line \d+: )?/, '');
  const isUntyped = (d: Diagnostic): boolean => d.code === 'type-error' && !!d.file && (javascript.has(bare(d.file)) || (own.has(bare(d.file)) && NO_TYPE.test(wordsOf(d))));
  if (!found.some(isUntyped)) return [...found];
  let source: ReadonlySet<string> | null = null;
  /** What TypeScript says of the source of the files in question, read as the output is. */
  const inSource = (): ReadonlySet<string> => {
    if (source) return source;
    const files = nodes.filter((n) => !n.css).map((n): EmittedFile => ({ path: n.data ? n.rel : `${bare(n.rel)}.${/<\/?[\w.]*>|\/>/.test(n.code) ? 'tsx' : 'ts'}`, contents: n.code, kind: 'module' }));
    try {
      const asked = new Set(found.filter(isUntyped).map((d) => bare(d.file ?? '')));
      source = new Set(typecheckReact(files, project, new Set(files.map((f) => f.path).filter((path) => asked.has(bare(path)) && /\.tsx?$/.test(path)))).map((p) => `${bare(p.path)} ${firstLine(p.message)}`));
    } catch {
      source = new Set();
    }
    return source;
  };
  const counts = new Map<string, number>();
  const rest = found.filter((d) => {
    if (!isUntyped(d)) return true;
    const file = d.file ?? '';
    const says = wordsOf(d);
    if (!(NO_TYPE.test(says) && javascript.has(bare(file))) && !inSource().has(`${bare(file)} ${says}`)) return true;
    counts.set(file, (counts.get(file) ?? 0) + 1);
    return false;
  });
  const notes = [...counts].map(([file, count]): Diagnostic => ({
    code: 'native-javascript',
    severity: 'info',
    message: `${javascript.has(bare(file)) ? 'It was written in JavaScript: ' : ''}${count === 1 ? 'one place in it has' : `${count} places in it have`} no type that TypeScript could go by, as in the source. It runs as it is; in a project that TypeScript checks strictly, start the file with // @ts-nocheck or write the types.`,
    file,
    target: 'react-native',
  }));
  return [...rest, ...notes];
}

const firstLine = (text: string): string => text.split('\n')[0] ?? '';
