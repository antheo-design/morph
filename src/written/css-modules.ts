import { existsSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import * as t from '@babel/types';
import { resolveLocal, type Project } from '../analyzer/deps.js';
import { parseSource } from '../analyzer/parse.js';
import { isCssModule } from '../analyzer/sheets.js';
import type { GraphNode } from '../pipeline.js';
import type { Diagnostic } from '../types.js';
import { changed, type Change } from './changes.js';

/**
 * CSS modules where the bundler has none of its own. Vite gives `import styles from './card.module.css'` to Vue and Svelte as
 * it does to React; Angular's build does not, so there each module becomes the plain sheet the bundler would have made of it
 * (`card.css`, its classes under names nobody else has) and a file with those names (`card.classes.ts`).
 */

interface Named {
  css: string;
  /** what the module gives for each of its classes, ids and keyframes: the new name, and those it composes */
  names: Map<string, string>;
  /** other modules that classes of this one are composed of */
  others: string[];
}

/** A short number that is always the same for the same text. */
function numberOf(text: string): string {
  let hash = 5381;
  for (const c of text) hash = ((hash * 33) ^ (c.codePointAt(0) ?? 0)) >>> 0;
  return hash.toString(36).slice(0, 5);
}

const NAME = String.raw`-?(?:[_a-zA-Z\u0080-\uffff]|\\.)(?:[\w\u0080-\uffff-]|\\.)*`;

/** Where the bracket, quote or comment that opens at `at` ends. */
function past(css: string, at: number): number {
  const c = css[at];
  if (css.startsWith('/*', at)) {
    const end = css.indexOf('*/', at + 2);
    return end < 0 ? css.length : end + 2;
  }
  if (c === '"' || c === "'") {
    let i = at + 1;
    while (i < css.length && css[i] !== c) i += css[i] === '\\' ? 2 : 1;
    return i + 1;
  }
  if (c === '(' || c === '[') {
    const close = c === '(' ? ')' : ']';
    let i = at + 1;
    while (i < css.length && css[i] !== close) i = /["'([]/.test(css[i]!) || css.startsWith('/*', i) ? past(css, i) : i + 1;
    return i + 1;
  }
  return at + 1;
}

class Renamer {
  readonly names = new Map<string, string>();
  readonly others: { name: string; from: string; names: string[] }[] = [];
  private readonly own: { name: string; names: string[] }[] = [];

  constructor(private readonly css: string, private readonly rename: (name: string) => string) {}

  run(): string {
    // an animation may be named before its keyframes are
    for (const [, name] of this.css.matchAll(/@(?:-webkit-)?keyframes\s+([\w-]+)/g)) this.named(name!);
    const css = this.block(0, this.css.length);
    for (const { name, names } of this.own) for (const one of names) this.names.set(name, `${this.names.get(name)} ${this.names.get(one) ?? one}`);
    return css;
  }

  private named(name: string): string {
    const plain = name.replace(/\\(.)/g, '$1');
    if (!this.names.has(plain)) this.names.set(plain, this.rename(plain));
    return this.names.get(plain)!;
  }

  /** Statements from one place to another: rules with their blocks, and declarations. */
  private block(from: number, to: number, within: string[] = []): string {
    const { css } = this;
    let out = '';
    let start = from;
    for (let at = from; at < to; ) {
      const c = css[at];
      if (c === '{') {
        let end = at + 1;
        for (let depth = 1; end < to && depth > 0; ) {
          if (css[end] === '{') depth++;
          else if (css[end] === '}') depth--;
          end = depth > 0 && /["'(]/.test(css[end]!) ? past(css, end) : css.startsWith('/*', end) ? past(css, end) : end + 1;
        }
        const prelude = css.slice(start, at);
        const at_ = /^\s*(?:\/\*[^]*?\*\/\s*)*@([\w-]+)/.exec(prelude)?.[1];
        const isFrames = at_?.endsWith('keyframes');
        const classes = [...prelude.matchAll(new RegExp(String.raw`(?:^|,)\s*\.(${NAME})\s*(?=,|$)`, 'g'))].map((m) => m[1]!);
        out += isFrames ? prelude.replace(/(keyframes\s+)([\w-]+)/, (_, word: string, name: string) => word + this.named(name)) : at_ && at_ !== 'scope' ? prelude : this.selector(prelude);
        out += `{${isFrames ? css.slice(at + 1, end - 1) : this.block(at + 1, end - 1, at_ ? within : classes)}}`;
        start = at = end;
      } else if (c === ';') {
        out += this.declaration(css.slice(start, at + 1), within);
        start = ++at;
      } else at = /["'(]/.test(c!) || css.startsWith('/*', at) ? past(css, at) : at + 1;
    }
    return out + this.declaration(css.slice(start, to), within);
  }

  /** Classes and ids of a selector under their new names, those in `:global(…)` as they are. */
  private selector(text: string): string {
    let out = '';
    let isGlobal = false;
    for (let at = 0; at < text.length; ) {
      const rest = text.slice(at);
      const mode = /^:(global|local)(\(?)/.exec(rest);
      if (mode) {
        const [all, which, open] = mode;
        if (open) {
          const end = past(text, at + all.length - 1);
          const inside = text.slice(at + all.length, end - 1);
          out += which === 'global' ? inside : this.selector(inside);
          at = end;
        } else {
          isGlobal = which === 'global';
          at += all.length + (/^\s*/.exec(text.slice(at + all.length))?.[0].length ?? 0);
        }
        continue;
      }
      const name = isGlobal ? null : new RegExp(`^([.#])(${NAME})`).exec(rest);
      if (name) {
        out += name[1]! + this.named(name[2]!);
        at += name[0].length;
        continue;
      }
      if (text[at] === ',') isGlobal = false;
      if (text[at] === '(') {
        const end = past(text, at);
        out += `(${isGlobal ? text.slice(at + 1, end - 1) : this.selector(text.slice(at + 1, end - 1))})`;
        at = end;
        continue;
      }
      const end = text[at] === '\\' ? at + 2 : /["'[]/.test(text[at]!) || text.startsWith('/*', at) ? past(text, at) : at + 1;
      out += text.slice(at, end);
      at = end;
    }
    return out;
  }

  private declaration(text: string, within: readonly string[]): string {
    const composes = /^\s*(?:\/\*[^]*?\*\/\s*)*composes\s*:\s*([^;]*?)(?:\s+from\s+([^;]+?))?\s*;?\s*$/i.exec(text);
    if (composes) {
      const names = composes[1]!.split(/[\s,]+/).filter(Boolean);
      const from = composes[2]?.replace(/^["']|["']$/g, '');
      for (const name of within) {
        this.named(name);
        if (from === undefined) this.own.push({ name, names });
        else if (from === 'global') this.names.set(name, [this.names.get(name), ...names].join(' '));
        else this.others.push({ name, from, names });
      }
      return '';
    }
    return /^\s*(?:-webkit-)?animation(?:-name)?\s*:/i.test(text) ? text.replace(/(:)([^]*)$/, (_, colon: string, value: string) => colon + value.replace(/(?<![\w-])[a-zA-Z_][\w-]*/g, (word) => this.names.get(word) ?? word)) : text;
  }
}

const KEY = /^[A-Za-z_$][\w$]*$/;

/** The files of a conversion with every CSS module as a plain sheet and the names of its classes; null when there is none. */
export function cssModulesOut(nodes: readonly GraphNode[], project: Project, diagnostics: Diagnostic[]): { nodes: GraphNode[]; project: Project } | null {
  const modules = new Map(nodes.filter((node) => node.css && isCssModule(node.rel) && node.raw === undefined).map((node) => [node.file, node]));
  if (!modules.size) return null;
  const rewritten = new Map(project.rewritten);
  const taken = new Set(nodes.map((node) => node.rel));
  const free = (stem: string, ending: string): string => {
    let rel = `${stem}${ending}`;
    for (let n = 2; taken.has(rel) || existsSync(resolve(project.root, rel)); n++) rel = `${stem}-${n}${ending}`;
    taken.add(rel);
    return rel;
  };
  const read = new Map<string, Named>();
  const namesOf = (node: GraphNode, asking: readonly string[] = []): Named => {
    const known = read.get(node.file);
    if (known) return known;
    const stem = posix.basename(node.rel).replace(/\.module\.\w+$/, '').replace(/[^\w-]/g, '-');
    const mark = numberOf(node.rel);
    const renamer = new Renamer(node.code, (name) => `${stem}_${name}_${mark}`);
    if (/@value\b/.test(node.code)) diagnostics.push({ code: 'css-module-value', severity: 'warning', message: `${node.rel} has @value names, which are left as they are written: put the values where they are used.`, file: node.rel, target: 'angular' });
    const css = renamer.run();
    const others = new Set<string>();
    for (const { name, from, names } of renamer.others) {
      const other = modules.get(resolve(node.file, '..', from));
      const given = other && !asking.includes(other.file) ? namesOf(other, [...asking, node.file]).names : null;
      if (other) others.add(other.file);
      else diagnostics.push({ code: 'css-module-composes', severity: 'warning', message: `.${name} of ${node.rel} takes classes from ${from}, which is not there: their styles are missing.`, file: node.rel, target: 'angular' });
      renamer.names.set(name, [renamer.names.get(name), ...names.map((one) => given?.get(one)).filter(Boolean)].join(' '));
    }
    const made = { css, names: renamer.names, others: [...others] };
    read.set(node.file, made);
    return made;
  };

  const sheets = new Map<string, GraphNode>();
  const classes = new Map<string, GraphNode>();
  for (const node of modules.values()) {
    const { css, names } = namesOf(node);
    const stem = node.rel.replace(/\.module\.\w+$/, '');
    const sheet = free(stem, '.css');
    sheets.set(node.file, { file: resolve(project.root, sheet), rel: sheet, code: css, deps: [], css: true });
    const rel = free(`${stem}.classes`, '.ts');
    const entries = [...names].map(([name, value]) => `  ${KEY.test(name) ? name : JSON.stringify(name)}: ${JSON.stringify(value)},\n`).join('');
    // a class may be asked for by a name that is only known when the app runs, and one that is not there is undefined
    const code = `/** The classes of ${posix.basename(sheet)}. */\nconst names = {\n${entries}};\nexport const classes: typeof names & { readonly [name: string]: string } = names;\n`;
    classes.set(node.file, { file: resolve(project.root, rel), rel, code, deps: [], css: false });
  }
  for (const node of [...sheets.values(), ...classes.values()]) rewritten.set(node.file, node.code);

  const out = nodes.flatMap((node): GraphNode[] => {
    const sheet = sheets.get(node.file);
    if (sheet) return [sheet, classes.get(node.file)!];
    if (node.css || node.data || !node.deps.some((file) => modules.has(file))) return [node];
    const deps = new Set(node.deps.filter((file) => !modules.has(file)));
    const changes: Change[] = [];
    const pathTo = ({ rel }: GraphNode): string => posix.relative(posix.dirname(node.rel), rel).replace(/^(?!\.)/, './');
    for (const statement of parseSource(node.code, node.file).program.body) {
      if (!t.isImportDeclaration(statement)) continue;
      const file = resolveLocal(node.file, statement.source.value, project);
      if (!file || !modules.has(file)) continue;
      const lines: string[] = [];
      // what a class is composed of comes before it, so that its own styles win
      const add = (of: string, seen: string[] = []): void => {
        if (seen.includes(of)) return;
        for (const other of namesOf(modules.get(of)!).others) add(other, [...seen, of]);
        const target = sheets.get(of)!;
        if (!deps.has(target.file) || of === file) lines.push(`import '${pathTo(target)}';`);
        deps.add(target.file);
      };
      add(file);
      const names = classes.get(file)!;
      if (statement.specifiers.length) deps.add(names.file);
      const from = pathTo(names).replace(/\.ts$/, '');
      const parts: string[] = [];
      for (const one of statement.specifiers) {
        const local = one.local.name;
        const wanted = t.isImportSpecifier(one) ? (t.isIdentifier(one.imported) ? one.imported.name : one.imported.value) : 'default';
        if (wanted === 'default') lines.push(`import { classes as ${local} } from '${from}';`);
        else parts.push(`${wanted}: ${local}`);
      }
      if (parts.length) {
        const all = `${posix.basename(names.rel).replace(/\W.*$/, '').replace(/^\d*/, '')}Classes`;
        lines.push(`import { classes as ${all} } from '${from}'; const { ${parts.join(', ')} } = ${all};`);
      }
      changes.push({ start: statement.start ?? 0, end: statement.end ?? 0, text: lines.join(' ') });
    }
    const code = changed(node.code, changes);
    rewritten.set(node.file, code);
    return [{ ...node, code, deps: [...deps] }];
  });
  return { nodes: out, project: { ...project, rewritten } };
}
