import { createHash } from 'node:crypto';
import * as t from '@babel/types';
import type { ClassRules, ProjectAnswers } from '../analyzer/answers.js';
import type { Project } from '../analyzer/deps.js';
import { TextParser } from '../form/parse.js';
import { codeText } from '../form/text.js';
import { TypeOracle } from '../ir/oracle.js';
import { TARGETS, type Target } from '../types.js';
import { lines } from './codec.js';
import { CodeNames, type CodeName } from './code-names.js';
import { unixLines, type Json } from './json.js';

/** One thing TypeScript said about a piece of a file. */
export interface TypeAnswer extends CodeName {
  /** which question: a method of TypeOracle, by the word in `ASKS` */
  ask: string;
  /** the answer; null when TypeScript could not say */
  is: Json;
  /** the targets it was said to, when another one was told something else */
  for?: Target[] | undefined;
}

/** What the project said while a component was saved: everything a conversion asks beyond the files themselves. */
export interface SavedAnswers {
  /** by the path of the file they are about */
  types: Map<string, TypeAnswer[]>;
  reactTypes: number | null;
  /** style sheets that a file outside the saved ones imports too */
  sharedSheets: Set<string>;
  tailwind: { uses: 'yes' | 'maybe' | 'no'; rules: { classes: string; css: string; notes: string[] }[] } | null;
  /** sheets written in Tailwind's own words, as plain CSS */
  compiledSheets: Map<string, string>;
}

export const noAnswers = (): SavedAnswers => ({ types: new Map(), reactTypes: null, sharedSheets: new Set(), tailwind: null, compiledSheets: new Map() });

/** The question a name in a file is asked: `in` and `of` alone say which one is meant. */
const BINDING = 'binding';
const keyOf = (n: CodeName, ask: string): string => JSON.stringify([n.in, n.of, n.nth, ask]);
/** What is asked about the classes of a file, so an answer is not taken for one about others. */
const classesHash = (classes: readonly string[]): string => createHash('sha256').update([...new Set(classes)].sort().join('\n')).digest('hex').slice(0, 16);

type Loc = t.SourceLocation | null | undefined;
type Shows = ReturnType<TypeOracle['elementKind']>;

/**
 * Each question of TypeOracle as a question to a list of answers: how it is named, and how its answer is written and read.
 * Recording and giving back use the same table, and a test holds it against the methods TypeOracle has.
 */
interface Ask<A> {
  word: (more: string) => string;
  write: (answer: A) => Json;
  read: (json: Json) => A;
  unsaid: () => A;
}

/** A type is kept as code is: more than one line is a list of them. */
const typeText = (type: t.TSType | null): Json => (type ? lines.write(codeText(type))! : null);
/** TypeOracle reads every type it gives from text that it calls oracle.ts, and the writers tell a type nobody wrote by that. */
const oracleTypes = new TextParser('oracle.ts');
const typeFrom = (json: Json): t.TSType | null => (json === null ? null : oracleTypes.type(lines.read(json, 'A type in the answers')));
const wordAsk = <W extends string>(word: string, unsaid: W | null, words: readonly W[]): Ask<W | null> => ({
  word: () => word,
  write: (a) => (a === unsaid ? null : a),
  read: (json) => words.find((w) => w === json) ?? unsaid,
  unsaid: () => unsaid,
});

/** The names an object has, `?` after one that may be missing. */
const memberAsk = (word: string): Ask<Map<string, boolean> | null> => ({
  word: () => word,
  write: (a) => a && [...a].map(([name, optional]) => (optional ? `${name}?` : name)),
  read: (json) => (Array.isArray(json) ? new Map(json.map((p) => [String(p).replace(/\?$/, ''), String(p).endsWith('?')])) : null),
  unsaid: () => null,
});

const ASKS = {
  typeOf: { word: () => `${BINDING} type`, write: typeText, read: typeFrom, unsaid: () => null } satisfies Ask<t.TSType | null>,
  mayHoldObject: { word: () => `${BINDING} may be an object`, write: (a) => a, read: (json) => (typeof json === 'boolean' ? json : null), unsaid: () => null } satisfies Ask<boolean | null>,
  holds: wordAsk(`${BINDING} holds`, null, ['plain', 'collection', 'class'] as const),
  tagKind: wordAsk(`${BINDING} tag`, null, ['component', 'tag', 'either'] as const),
  numberKind: wordAsk('number', 'maybe', ['number', 'maybe', 'never'] as const),
  functionKind: wordAsk('function', 'maybe', ['function', 'maybe', 'never'] as const),
  mayBeCalled: { word: () => 'may be called', write: (a) => a || null, read: (json) => json === true, unsaid: () => false } satisfies Ask<boolean>,
  elementKind: {
    word: () => 'shows',
    write: (a) => (a.unknown && !a.element && !a.text ? null : (['element', 'text', 'unknown'] as const).filter((k) => a[k])),
    read: (json) => (Array.isArray(json) ? { element: json.includes('element'), text: json.includes('text'), unknown: json.includes('unknown') } : { element: false, text: false, unknown: true }),
    unsaid: () => ({ element: false, text: false, unknown: true }),
  } satisfies Ask<Shows>,
  propertiesOf: memberAsk('properties'),
  membersOf: memberAsk('own properties'),
  takenApart: wordAsk('taken apart', 'text', ['list', 'collection', 'text'] as const),
  mayBeNull: { word: () => 'may be null', write: (a) => a, read: (json) => json !== false, unsaid: () => true } satisfies Ask<boolean>,
  mayHoldProperty: { word: (name) => `may hold ${name}`, write: (a) => a, read: (json) => (typeof json === 'boolean' ? json : null), unsaid: () => null } satisfies Ask<boolean | null>,
  membersOfType: {
    word: () => 'members',
    write: (a) => a && typeText(t.tsTypeLiteral([...a].map(([name, m]) => Object.assign(t.tsPropertySignature(t.isValidIdentifier(name, false) ? t.identifier(name) : t.stringLiteral(name), t.tsTypeAnnotation(m.type)), { optional: m.optional })))),
    read(json) {
      const type = typeFrom(json);
      if (!t.isTSTypeLiteral(type)) return null;
      return new Map(type.members.flatMap((m) => (t.isTSPropertySignature(m) && m.typeAnnotation ? [[t.isStringLiteral(m.key) ? m.key.value : t.isIdentifier(m.key) ? m.key.name : '', { type: m.typeAnnotation.typeAnnotation, optional: m.optional === true }] as const] : [])));
    },
    unsaid: () => null,
  } satisfies Ask<ReturnType<TypeOracle['membersOfType']>>,
  typeOfExpression: { word: () => 'type', write: typeText, read: typeFrom, unsaid: () => null } satisfies Ask<t.TSType | null>,
  askedTypes: {
    word: () => 'asked for as',
    write: (a) => (a.size ? [...a].sort() : null),
    read: (json) => new Set(Array.isArray(json) ? json.filter((v) => typeof v === 'string') : []),
    unsaid: () => new Set(),
  } satisfies Ask<Set<string>>,
  literalValues: {
    word: (more) => `one of${more}`,
    write: (a) => a && [...a],
    read: (json) => (Array.isArray(json) ? new Set(json.filter((v): v is string | number => typeof v === 'string' || typeof v === 'number')) : null),
    unsaid: () => null,
  } satisfies Ask<Set<string | number> | null>,
  typeAt: { word: () => 'type of the name', write: typeText, read: typeFrom, unsaid: () => null } satisfies Ask<t.TSType | null>,
};

/** The questions there is an entry for. `typeAtLocation` is `typeAt` by line and column. */
export const ASKED = [...Object.keys(ASKS), 'typeAtLocation'];

/**
 * TypeOracle with every question going through one place, `answer`, which is given how TypeScript itself would answer.
 */
abstract class AnsweredTypes extends TypeOracle {
  constructor(
    project: Project,
    files: string[],
    texts: ReadonlyMap<string, string>,
    /** the names of the pieces of each file, by its absolute path */
    private readonly names: (file: string) => CodeNames | null,
  ) {
    super(project, files, texts);
  }

  protected abstract answer<A>(file: string, name: CodeName, ask: Ask<A>, more: string, typescript: () => A): A;

  private about<A>(file: string, loc: Loc, ask: Ask<A>, typescript: () => A, more = ''): A {
    const names = this.names(file);
    return loc && names ? this.answer(file, names.at(loc), ask, more, typescript) : ask.unsaid();
  }

  override typeOf(file: string, fnName: string, name: string): t.TSType | null {
    return this.answer(file, { in: fnName, of: name, nth: 1 }, ASKS.typeOf, '', () => super.typeOf(file, fnName, name));
  }

  override mayHoldObject(file: string, fnName: string, name: string): boolean | null {
    return this.answer(file, { in: fnName, of: name, nth: 1 }, ASKS.mayHoldObject, '', () => super.mayHoldObject(file, fnName, name));
  }

  override holds(file: string, fnName: string, name: string): 'plain' | 'collection' | 'class' | null {
    return this.answer(file, { in: fnName, of: name, nth: 1 }, ASKS.holds, '', () => super.holds(file, fnName, name));
  }

  override tagKind(file: string, fnName: string, name: string): 'component' | 'tag' | 'either' | null {
    return this.answer(file, { in: fnName, of: name, nth: 1 }, ASKS.tagKind, '', () => super.tagKind(file, fnName, name));
  }

  override numberKind(file: string, loc: Loc): 'number' | 'maybe' | 'never' {
    return this.about(file, loc, ASKS.numberKind, () => super.numberKind(file, loc)) ?? 'maybe';
  }

  override elementKind(file: string, loc: Loc): Shows {
    return this.about(file, loc, ASKS.elementKind, () => super.elementKind(file, loc));
  }

  override functionKind(file: string, loc: Loc): 'function' | 'maybe' | 'never' {
    return this.about(file, loc, ASKS.functionKind, () => super.functionKind(file, loc)) ?? 'maybe';
  }

  override mayBeCalled(file: string, loc: Loc): boolean {
    return this.about(file, loc, ASKS.mayBeCalled, () => super.mayBeCalled(file, loc));
  }

  override propertiesOf(file: string, loc: Loc): Map<string, boolean> | null {
    return this.about(file, loc, ASKS.propertiesOf, () => super.propertiesOf(file, loc));
  }

  override membersOf(file: string, loc: Loc): Map<string, boolean> | null {
    return this.about(file, loc, ASKS.membersOf, () => super.membersOf(file, loc));
  }

  override takenApart(file: string, pattern: Loc): 'list' | 'collection' | 'text' {
    return this.about(file, pattern, ASKS.takenApart, () => super.takenApart(file, pattern)) ?? 'text';
  }

  override mayBeNull(file: string, name: Loc): boolean {
    return this.about(file, name, ASKS.mayBeNull, () => super.mayBeNull(file, name));
  }

  override mayHoldProperty(file: string, loc: Loc, name: string): boolean | null {
    return this.about(file, loc, ASKS.mayHoldProperty, () => super.mayHoldProperty(file, loc, name), name);
  }

  override membersOfType(file: string, loc: Loc): Map<string, { type: t.TSType; optional: boolean }> | null {
    return this.about(file, loc, ASKS.membersOfType, () => super.membersOfType(file, loc));
  }

  override typeOfExpression(file: string, loc: Loc): t.TSType | null {
    return this.about(file, loc, ASKS.typeOfExpression, () => super.typeOfExpression(file, loc));
  }

  override askedTypes(file: string, loc: Loc): Set<string> {
    return this.about(file, loc, ASKS.askedTypes, () => super.askedTypes(file, loc));
  }

  override literalValues(file: string, loc: Loc, orNothing = false): Set<string | number> | null {
    return this.about(file, loc, ASKS.literalValues, () => super.literalValues(file, loc, orNothing), orNothing ? ' or nothing' : '');
  }

  override typeAtLocation(file: string, line: number, column: number): t.TSType | null {
    const at = this.names(file)?.offset({ line, column });
    return at === undefined || Number.isNaN(at) ? null : this.typeAt(file, at);
  }

  override typeAt(file: string, pos: number): t.TSType | null {
    const names = this.names(file);
    return names ? this.answer(file, names.identifierAt(pos), ASKS.typeAt, '', () => super.typeAt(file, pos)) : null;
  }
}

class RecordingTypes extends AnsweredTypes {
  constructor(project: Project, files: string[], texts: ReadonlyMap<string, string>, names: (file: string) => CodeNames | null, private readonly note: (file: string, name: CodeName, ask: string, is: Json) => void) {
    super(project, files, texts, names);
  }

  protected answer<A>(file: string, name: CodeName, ask: Ask<A>, more: string, typescript: () => A): A {
    const answer = typescript();
    this.note(file, name, ask.word(more), ask.write(answer));
    return answer;
  }
}

class SavedTypes extends AnsweredTypes {
  constructor(project: Project, files: string[], texts: ReadonlyMap<string, string>, names: (file: string) => CodeNames | null, private readonly find: (file: string, name: CodeName, ask: string) => Json | undefined) {
    super(project, files, texts, names);
  }

  protected answer<A>(file: string, name: CodeName, ask: Ask<A>, more: string): A {
    const json = this.find(file, name, ask.word(more));
    return json === undefined || json === null ? ask.unsaid() : ask.read(json);
  }
}

/** The files of a conversion: how each is called in a .morph file, and the text it is converted from. */
export interface Texts {
  /** by absolute path */
  codes: ReadonlyMap<string, string>;
  pathOf: (file: string) => string;
}

/** The same files as a target is made of them: some are written another way first, and it asks about that text. */
const asWritten = (texts: Texts, rewritten: Project['rewritten']): Texts => (rewritten?.size ? { ...texts, codes: new Map([...texts.codes, ...rewritten]) } : texts);

function namesOf(texts: Texts): (file: string) => CodeNames | null {
  const known = new Map<string, CodeNames | null>();
  return (file) => {
    if (!known.has(file)) {
      const code = texts.codes.get(file);
      known.set(file, code === undefined ? null : new CodeNames(file, code));
    }
    return known.get(file) ?? null;
  };
}

/** Asks the project on disk, and keeps what it says. `saved()` is all of it, in the order of the code. */
export class Recorder implements ProjectAnswers {
  private readonly answers = noAnswers();
  /** what each target was told, by file and question */
  private readonly told = new Map<string, Map<string, { name: CodeName; ask: string; to: Map<Target, Json> }>>();

  constructor(
    private readonly project: Project,
    private readonly texts: Texts,
  ) {}

  types(target: Target, files: string[], project?: Project): TypeOracle {
    const texts = asWritten(this.texts, project?.rewritten);
    return new RecordingTypes(this.project, files, texts.codes, namesOf(texts), (file, name, ask, is) => {
      const path = this.texts.pathOf(file);
      const of = this.told.get(path) ?? new Map<string, { name: CodeName; ask: string; to: Map<Target, Json> }>();
      this.told.set(path, of);
      const key = keyOf(name, ask);
      const entry = of.get(key) ?? { name, ask, to: new Map<Target, Json>() };
      of.set(key, entry);
      entry.to.set(target, is);
    });
  }

  text(file: string): string | null {
    return this.texts.codes.get(file) ?? null;
  }

  reactTypes(ask: () => number | null): number | null {
    return (this.answers.reactTypes = ask());
  }

  sheetIsShared(file: string, ask: () => boolean): boolean {
    const shared = ask();
    if (shared) this.answers.sharedSheets.add(this.texts.pathOf(file));
    return shared;
  }

  usesTailwind(ask: () => 'yes' | 'maybe' | 'no'): 'yes' | 'maybe' | 'no' {
    const uses = ask();
    this.answers.tailwind = { rules: this.answers.tailwind?.rules ?? [], uses };
    return uses;
  }

  async classRules(classes: readonly string[], ask: () => Promise<ClassRules>): Promise<ClassRules> {
    const { css, notes } = await ask();
    // asked again, for fewer classes, when a file goes to a web view after all
    const { uses, rules } = (this.answers.tailwind ??= { uses: 'maybe', rules: [] });
    const asked = classesHash(classes);
    this.answers.tailwind = { uses, rules: [...rules.filter((r) => r.classes !== asked), { classes: asked, css: unixLines(css), notes }] };
    return { css, notes };
  }

  async compiledSheet(file: string, ask: () => Promise<string>): Promise<string> {
    const css = await ask();
    this.answers.compiledSheets.set(this.texts.pathOf(file), unixLines(css));
    return css;
  }

  saved(): SavedAnswers {
    const types = new Map<string, TypeAnswer[]>();
    for (const path of [...this.told.keys()].sort()) types.set(path, [...this.told.get(path)!.values()].sort(byPiece).flatMap(answersOf));
    return { ...this.answers, types };
  }
}

const compare = (a: string | number, b: string | number): number => (a < b ? -1 : a > b ? 1 : 0);
const byPiece = (a: { name: CodeName; ask: string }, b: { name: CodeName; ask: string }): number =>
  compare(a.name.in, b.name.in) || compare(a.name.of, b.name.of) || a.name.nth - b.name.nth || compare(a.ask, b.ask);

/** One entry when every target was told the same, else one for each answer. */
function answersOf({ name, ask, to }: { name: CodeName; ask: string; to: Map<Target, Json> }): TypeAnswer[] {
  const groups = new Map<string, { is: Json; for: Target[] }>();
  for (const target of TARGETS) {
    const is = to.get(target);
    if (is === undefined) continue;
    const key = JSON.stringify(is);
    const group = groups.get(key) ?? { is, for: [] };
    groups.set(key, group);
    group.for.push(target);
  }
  return [...groups.values()].map((g) => ({ ...name, ask, is: g.is, ...(groups.size > 1 ? { for: g.for } : {}) }));
}

/**
 * Gives back what a file says. What TypeScript could not say was kept as null, so a question with no answer at all is one
 * that the version of Morph that wrote the file did not ask. It is answered as TypeScript answers what it does not know,
 * and named in `unanswered`.
 */
export class SavedProject implements ProjectAnswers {
  private readonly missing = new Set<string>();
  private readonly found = new Map<string, TypeAnswer[]>();

  constructor(
    private readonly project: Project,
    private readonly texts: Texts,
    private readonly answers: SavedAnswers,
  ) {
    for (const [path, list] of answers.types) {
      for (const a of list) {
        const key = `${path}\n${keyOf(a, a.ask)}`;
        this.found.set(key, [...(this.found.get(key) ?? []), a]);
      }
    }
  }

  /** the questions the file has no answer for, in words */
  get unanswered(): string[] {
    return [...this.missing];
  }

  types(target: Target, files: string[], project?: Project): TypeOracle {
    const texts = asWritten(this.texts, project?.rewritten);
    return new SavedTypes(this.project, files, texts.codes, namesOf(texts), (file, name, ask) => {
      const key = `${this.texts.pathOf(file)}\n${keyOf(name, ask)}`;
      const answer = this.found.get(key)?.find((a) => !a.for || a.for.includes(target));
      if (!answer) this.missing.add(`${ask} of ${name.of}${name.in ? ` in ${name.in}` : ''}, ${this.texts.pathOf(file)}`);
      return answer?.is;
    });
  }

  text(file: string): string | null {
    return this.texts.codes.get(file) ?? null;
  }

  reactTypes(): number | null {
    return this.answers.reactTypes;
  }

  sheetIsShared(file: string): boolean {
    return this.answers.sharedSheets.has(this.texts.pathOf(file));
  }

  usesTailwind(): 'yes' | 'maybe' | 'no' {
    if (!this.answers.tailwind) this.missing.add('whether the project uses Tailwind');
    return this.answers.tailwind?.uses ?? 'no';
  }

  async classRules(classes: readonly string[]): Promise<ClassRules> {
    const asked = classesHash(classes);
    const rules = this.answers.tailwind?.rules ?? [];
    const found = rules.find((r) => r.classes === asked);
    if (!found) this.missing.add('the style rules of its classes');
    const { css = '', notes = [] } = found ?? rules[0] ?? {};
    return { css, notes };
  }

  async compiledSheet(file: string): Promise<string> {
    const css = this.answers.compiledSheets.get(this.texts.pathOf(file));
    if (css === undefined) this.missing.add(`what Tailwind makes of ${this.texts.pathOf(file)}`);
    return css ?? '';
  }
}
