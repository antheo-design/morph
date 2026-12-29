import { createHash } from 'node:crypto';
import * as t from '@babel/types';
import { parseSource } from '../analyzer/parse.js';
import { declaredBy } from '../form/scope.js';

/** A piece of code, by what it is and not by where: the `nth` time `of` is written in the declaration `in`. */
export interface CodeName {
  in: string;
  of: string;
  nth: number;
}

/** Longer code than this is named by how it starts and a hash of all of it. */
const LONGEST = 80;

/**
 * Names for the pieces of a file, so an answer about one of them holds as long as the code is the same, however it is
 * laid out. A name is worked out from the text alone.
 */
export class CodeNames {
  private readonly byRange = new Map<string, CodeName>();
  private readonly byStart = new Map<number, CodeName>();
  private readonly lineStarts: number[] = [0];

  constructor(file: string, code: string) {
    for (let i = code.indexOf('\n'); i >= 0; i = code.indexOf('\n', i + 1)) this.lineStarts.push(i + 1);
    for (const s of parseSource(code, file).program.body) {
      const within = declaredBy(s)[0] ?? typeName(s) ?? '';
      const seen = new Map<string, number>();
      const pieces: t.Node[] = [];
      t.traverseFast(s, (n) => void pieces.push(n));
      // in the order they are written, a longer piece before the ones it begins with
      pieces.sort((a, b) => a.start! - b.start! || b.end! - a.end!);
      const next = (of: string): CodeName => {
        const nth = (seen.get(of) ?? 0) + 1;
        seen.set(of, nth);
        return { in: within, of, nth };
      };
      for (const n of pieces) {
        const range = `${n.start}-${n.end}`;
        let name = this.byRange.get(range);
        if (!name) this.byRange.set(range, (name = next(named(code.slice(n.start!, n.end!)))));
        // a parameter's own node ends after its type; the name in front of it is a piece as well
        if (t.isIdentifier(n) || t.isJSXIdentifier(n)) this.byStart.set(n.start!, name.of === n.name ? name : next(n.name));
      }
    }
  }

  /** The piece from one place to another. One that no piece of the code matches has its place for a name. */
  at(loc: t.SourceLocation): CodeName {
    const range = `${this.offset(loc.start)}-${this.offset(loc.end)}`;
    return this.byRange.get(range) ?? placeName(range);
  }

  /** The identifier that starts at an offset. */
  identifierAt(start: number): CodeName {
    return this.byStart.get(start) ?? placeName(String(start));
  }

  offset(position: { line: number; column: number }): number {
    return (this.lineStarts[position.line - 1] ?? Number.NaN) + position.column;
  }
}

const placeName = (range: string): CodeName => ({ in: '', of: `@${range}`, nth: 1 });

function typeName(s: t.Statement): string | undefined {
  const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
  return t.isTSInterfaceDeclaration(d) || t.isTSTypeAliasDeclaration(d) ? d.id.name : undefined;
}

/** Code without what a formatter decides: line breaks, space inside brackets, commas before a closing one. */
function named(code: string): string {
  const flat = code
    .replace(/\s+/g, ' ')
    .replace(/([([{]) /g, '$1')
    .replace(/,? ([)\]}])/g, '$1')
    .trim();
  if (flat.length <= LONGEST) return flat;
  return `${flat.slice(0, LONGEST - 20)}… #${createHash('sha256').update(flat).digest('hex').slice(0, 12)}`;
}
