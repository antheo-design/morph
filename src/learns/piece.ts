import * as t from '@babel/types';
import { makeProject } from '../analyzer/deps.js';
import { parseSource } from '../analyzer/parse.js';
import { buildGraph, emitTarget } from '../pipeline.js';
import type { CompileOptions, Diagnostic, Target } from '../types.js';
import { declaredBy, freeNames, isName, statementNames, walk } from './names.js';
import { splice } from './rewrite.js';

/** The smallest piece found of a refused file that is refused for the same reason. */
export interface Piece {
  code: string;
  target: Target;
  /** what the compiler said of it */
  error: { code: string; message: string; /** the message without names and texts of the project in it */ told: string };
}

/** A word or a number, in any script. */
const WORD = /[\p{L}\p{N}_$]+/gu;
const wordsOf = (text: string): Set<string> => new Set(text.match(WORD) ?? []);

/** How many smaller files are tried; each takes the compiler some tens of milliseconds. */
const MOST_TRIES = 160;

/**
 * Leaves out of a file whatever can go while the compiler still refuses it with the same error, so what is left shows the
 * reason and little else.
 */
export async function smallestPiece(file: string, code: string, target: Target, error: Diagnostic, options: Pick<CompileOptions, 'root' | 'aliases' | 'signal'>): Promise<Piece> {
  const project = makeProject(file, options);
  const checked = error.code === 'validation-failed';
  const refusal = async (text: string): Promise<Diagnostic | null> => {
    options.signal?.throwIfAborted();
    const now = { ...project, rewritten: new Map([[file, text]]) };
    const { nodes, diagnostics } = buildGraph(file, now);
    if (!nodes.some((n) => n.file === file) || diagnostics.some((d) => d.severity === 'error')) return null;
    const result = await emitTarget(target, nodes, now, checked, false, options.signal).catch(() => null);
    return result?.diagnostics.find((d) => d.severity === 'error' && d.code === error.code && kind(d.message) === kind(error.message)) ?? null;
  };
  let now = uncommented(code, file);
  let said = error;
  const known = unbound(now, file);
  let tries = 0;
  for (let smaller = true; smaller && tries < MOST_TRIES; ) {
    smaller = false;
    // the largest parts first: a whole component that is not needed goes in one step
    for (const cut of cutsOf(now, file)) {
      if (tries++ >= MOST_TRIES) break;
      const text = splice(now, [cut]);
      // nothing may be left that reads what is gone: it would be refused for another reason, or mean nothing
      const still = [...(unbound(text, file) ?? ['?'])].every((n) => known?.has(n)) ? await refusal(text) : null;
      if (!still) continue;
      now = text;
      said = still;
      smaller = true;
      break;
    }
  }
  const around = buildGraph(file, project).nodes.map((n) => `${n.rel} ${n.code}`).join('\n');
  return { code: tidy(now), target, error: { code: said.code, message: said.message, told: unnamed(said.message, now, wordsOf(around)) } };
}

/**
 * The compiler's sentence without the names and texts of the person's code in it. What it quotes may come from another file of
 * the project, so there every word a file of the project has counts as theirs.
 */
function unnamed(message: string, code: string, project: ReadonlySet<string>): string {
  const neutral = wordsOf(anonymous(code, 'piece.tsx'));
  const own = wordsOf(code);
  const plainly = (text: string, theirs: (word: string) => boolean): string => text.replace(WORD, (w) => (theirs(w) && !neutral.has(w) ? 'it' : w));
  return message
    .replace(/[\p{L}\p{N}_./\\@$-]+\.(?:[cm]?[jt]sx?|vue|svelte|css|json)\b/gu, 'the file')
    .split(/(`[^`]*`|"[^"]*"|'[^']*')/)
    .map((part, i) => plainly(part, i % 2 ? (w) => own.has(w) || project.has(w) : (w) => own.has(w)))
    .join('');
}

/** What an error says, without the names in it. */
const kind = (message: string): string => message.replace(/"[^"]*"|<[^>]*>|`[^`]*`|\b[A-Z]\w*\b|\d+/g, '').slice(0, 60);
const tidy = (code: string): string => code.replace(/[ \t]+$/gm, '').replace(/\s+(\/>|>(?!\s\S))/g, (all, end: string) => (/\n/.test(all) ? all : end)).replace(/\n\s*\n/g, '\n').trim();

/** The names a file reads that nothing in it declares; null when it cannot be read. */
function unbound(code: string, file: string): Set<string> | null {
  try {
    return new Set(freeNames(parseSource(code, file).program).keys());
  } catch {
    return null;
  }
}

function uncommented(code: string, file: string): string {
  return splice(code, (parseSource(code, file).comments ?? []).map((c) => ({ start: c.start ?? 0, end: c.end ?? 0, text: '' }))).replace(/\{\s*\}(?=\s*<)/g, '');
}

interface Cut {
  start: number;
  end: number;
  text: string;
}

/**
 * Everything that may be left out of a file, the largest first. A variable that gets another value on the way (`let x = a;
 * if (on) x = <b>{x}</b>`) stays whole: without the condition, or without the place that reads it, the piece would be
 * another problem than the file's, and a rule for it would not fit.
 */
function cutsOf(code: string, file: string): Cut[] {
  const cuts: Cut[] = [];
  const cut = (n: t.Node, text = ''): void => {
    const [start, end] = [n.start ?? 0, n.end ?? 0];
    const [comma] = text ? [] : (/^\s*,/.exec(code.slice(end)) ?? []);
    if (end > start) cuts.push({ start, end: end + (comma?.length ?? 0), text });
  };
  const { program } = parseSource(code, file);
  const changed = new Set<string>();
  walk(program, (n) => {
    if (t.isAssignmentExpression(n) && t.isIdentifier(n.left)) changed.add(n.left.name);
  });
  const has = (n: t.Node, test: (inner: t.Node) => boolean): boolean => {
    let found = false;
    walk(n, (inner) => {
      if (test(inner)) found = true;
    });
    return found || test(n);
  };
  const reads = (n: t.Node): boolean => changed.size > 0 && has(n, (inner) => t.isIdentifier(inner) && changed.has(inner.name));
  walk(program, (n, above) => {
    const parent = above[above.length - 1];
    if (!parent) return;
    if (t.isStatement(n) && (t.isProgram(parent.node) || t.isBlockStatement(parent.node))) cut(n);
    if (!t.isStatement(n) && reads(n)) return;
    if (parent.key === 'children' && !(t.isJSXText(n) && !n.value.trim())) cut(n);
    if (t.isJSXAttribute(n) || t.isJSXSpreadAttribute(n)) cut(n);
    if (parent.key === 'elements' || parent.key === 'properties' || parent.key === 'params' || (parent.key === 'arguments' && parent.index > 0)) cut(n);
    if (t.isTSTypeAnnotation(n) || t.isTSTypeParameterInstantiation(n)) cut(n);
    // one side in place of the whole: `a && b`, `a ? b : c`, an element around another. A call and its function stay as they are
    const text = code.slice(n.start ?? 0, n.end ?? 0);
    if ((t.isLogicalExpression(parent.node) || t.isConditionalExpression(parent.node)) && parent.key !== 'test') cut(parent.node, `(${text})`);
    if (t.isJSXElement(parent.node) && t.isJSXElement(n)) cut(parent.node, text);
    if (t.isIfStatement(parent.node) && parent.key !== 'test' && !has(n, (inner) => t.isAssignmentExpression(inner) && t.isIdentifier(inner.left))) cut(parent.node, text);
  });
  return cuts.sort((a, b) => b.end - b.start - b.text.length - (a.end - a.start - a.text.length));
}

const PAGE: ReadonlySet<string> = new Set(['window', 'document', 'localStorage', 'sessionStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'IntersectionObserver', 'ResizeObserver', 'MutationObserver', 'matchMedia', 'React']);
const fromReact = (s: t.ImportDeclaration): boolean => /^react(?:-dom)?(?:\/|$)/.test(s.source.value);

/** Names every program has, which say nothing about the one they are in. */
const PLAIN: ReadonlySet<string> = new Set(
  'length map filter forEach reduce flatMap find findIndex some every slice concat join includes indexOf push pop shift unshift splice sort reverse toSorted toReversed at keys values entries from isArray fill has get set add delete clear size toString toFixed trim split replace toUpperCase toLowerCase startsWith endsWith padStart repeat charAt current key ref children className style target currentTarget value checked preventDefault stopPropagation then catch finally width height top left right bottom x y clientX clientY log error min max round floor ceil abs props defaultValue Provider Consumer displayName default Fragment'.split(' '),
);

const SVG_DASHED = /^(?:accept|accent|alignment|baseline|clip|color|dominant|fill|flood|font|glyph|http|image|letter|lighting|marker|overline|paint|pointer|shape|stop|strikethrough|stroke|text|transform|underline|unicode|vector|vertical|word|writing)-/;

/**
 * The same code without anything of its owner's: names, texts, addresses and types are put as neutral words. What React, the
 * page and the language call things stays, since that is what the code is about.
 */
export function anonymous(code: string, file: string): string {
  const { program } = parseSource(code, file);
  const own = new Set<string>();
  const react = new Set<string>();
  for (const s of program.body) {
    if (t.isImportDeclaration(s) && fromReact(s)) for (const n of statementNames(s)) react.add(n.name);
  }
  walk(program, (n) => {
    for (const d of declaredBy(n)) if (!react.has(d.name)) own.add(d.name);
  });
  // a name nothing declares, and no program has: something of the project's that a piece was cut away from
  for (const n of freeNames(program).keys()) if (!react.has(n) && !(n in globalThis) && !PAGE.has(n)) own.add(n);
  const names = new Map<string, string>();
  const counts = new Map<string, number>();
  const next = (kind: string): string => {
    const i = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, i);
    return `${kind}${i}`;
  };
  const rename = (name: string, field: boolean): string => {
    const key = `${field ? '.' : ''}${name}`;
    let to = names.get(key);
    if (to === undefined) {
      to = next(/^use[A-Z]/.test(name) ? 'useOwn' : /^set[A-Z]/.test(name) ? 'setOwn' : /^on[A-Z]/.test(name) ? 'onOwn' : /^[A-Z]/.test(name) ? 'Part' : field ? 'field' : 'name');
      names.set(key, to);
    }
    return to;
  };
  const edits: Cut[] = [];
  const put = (n: t.Node, text: string): void => void edits.push({ start: n.start ?? 0, end: n.end ?? 0, text });
  walk(program, (n, above) => {
    const parent = above[above.length - 1]?.node;
    if (t.isTSTypeAnnotation(n) || t.isTSTypeParameterInstantiation(n) || t.isTSTypeParameterDeclaration(n) || t.isTSInterfaceDeclaration(n) || t.isTSTypeAliasDeclaration(n)) {
      put(n, '');
      return false;
    }
    if (t.isTSAsExpression(n) || t.isTSSatisfiesExpression(n)) edits.push({ start: n.expression.end ?? 0, end: n.end ?? 0, text: '' });
    if ((t.isTSAsExpression(parent) || t.isTSSatisfiesExpression(parent)) && n === parent.typeAnnotation) return false;
    if (t.isImportDeclaration(n)) {
      // what is imported matters, not from where
      if (!fromReact(n)) put(n, `import { ${statementNames(n).map((x) => rename(x.name, false)).join(', ')} } from './own${counts.set('own', (counts.get('own') ?? 0) + 1).get('own')}';`);
      return false;
    }
    if (t.isStringLiteral(n) && !t.isDirective(parent)) {
      if (n.value) put(n, t.isJSXAttribute(parent) ? `"${next('text')}"` : `'${next('text')}'`);
    } else if (t.isTemplateElement(n)) {
      if (n.value.raw.trim()) put(n, next('text'));
    } else if (t.isJSXText(n)) {
      if (n.value.trim()) put(n, next('text'));
    } else if (t.isRegExpLiteral(n)) {
      put(n, `/${next('text')}/${n.flags}`);
    } else if (t.isJSXIdentifier(n) && n.name.includes('-') && !n.name.startsWith('aria-')) {
      // `data-…` and the tags of custom elements are named by whoever wrote them; SVG has a few names with a dash as well
      const word = n.name.startsWith('data-') ? n.name.slice(5) : n.name;
      if (!SVG_DASHED.test(n.name)) put(n, `${n.name.startsWith('data-') ? 'data' : 'own'}-${rename(word, true)}`);
    } else if (t.isIdentifier(n) || t.isJSXIdentifier(n)) {
      const tag = above[above.length - 2]?.node;
      const plain = PLAIN.has(n.name) || /^on[A-Z]/.test(n.name);
      if (isName(n, above[above.length - 1])) {
        if (own.has(n.name) && !react.has(n.name)) put(n, rename(n.name, false));
      } else if (t.isJSXAttribute(parent)) {
        // an attribute of a component of its own; the page's attributes stay
        if (!plain && t.isJSXOpeningElement(tag) && !(t.isJSXIdentifier(tag.name) && /^[a-z]/.test(tag.name.name))) put(n, rename(n.name, true));
      } else if (!plain && !react.has(n.name) && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent) || t.isObjectProperty(parent) || t.isObjectMethod(parent) || t.isClassMethod(parent) || t.isClassProperty(parent) || t.isPrivateName(parent) || t.isJSXMemberExpression(parent) || t.isJSXNamespacedName(parent))) put(n, rename(n.name, true));
    }
    return undefined;
  });
  // `{ name }` is its key and its value: one place, one edit
  const once = edits.filter((e, i) => edits.findIndex((o) => o.start === e.start && o.end === e.end) === i);
  return tidy(splice(code, once.filter((e) => !once.some((o) => o !== e && o.start <= e.start && e.end <= o.end))));
}

