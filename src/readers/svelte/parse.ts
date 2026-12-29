import * as t from '@babel/types';
import { parse as parseSvelte, type AST } from 'svelte/compiler';
import { parseStatements, parseTemplateExpression, parseTemplatePattern, parseTemplateStatements, type Start } from '../../form/live/script.js';
import { copy } from '../../form/rename.js';
import { innerParts, isTag, type Code, type Fragment, type SvelteNode } from './nodes.js';
import type { Report } from './report.js';

/** A `.svelte` file taken apart by Svelte's own parser; its code is parsed again by Babel, whose nodes the form is made of. */
export interface SvelteFile {
  fragment: Fragment;
  /** `<script module>` */
  module: t.Statement[];
  /** `<script>` */
  instance: t.Statement[];
  options: AST.Root['options'];
  css: AST.Root['css'];
  typescript: boolean;
  /** the attribute `generics` of the script */
  generics: string | null;
  code: TemplateCode;
}

export function parseSvelteFile(code: string, report: Report): SvelteFile | null {
  let root: AST.Root;
  try {
    root = parseSvelte(code, { modern: true });
  } catch (error) {
    const { message, position } = error as { message: string; position?: [number, number] };
    const [start, end] = position ?? [0, 0];
    report.lose('svelte-syntax', `Svelte cannot parse this file: ${message.split('\n')[0]!.replace(/\.$/, '')}.`, report.lines.at({ start, end }, report.file));
    return null;
  }
  const language = (script: AST.Script | null): string => (script && textOf(script, 'lang')) ?? 'js';
  const typescript = [root.instance, root.module].some((s) => /^(?:ts|typescript)$/.test(language(s)));
  const statements = (script: AST.Script | null): t.Statement[] => {
    if (!script) return [];
    if (!/^(?:ts|typescript|js|javascript)$/.test(language(script))) {
      report.lose('svelte-script-language', `The script is written in ${language(script)}, which this reader does not know.`, report.lines.at(script, report.file));
      return [];
    }
    const { start, end } = script.content as unknown as Code;
    return parseStatements(code.slice(start, end), typescript ? 'ts' : 'js', startAt(start, report), report, report.lines.at(script, report.file));
  };
  const file: SvelteFile = {
    fragment: root.fragment,
    module: statements(root.module),
    instance: statements(root.instance),
    options: root.options,
    css: root.css,
    typescript,
    generics: root.instance ? textOf(root.instance, 'generics') : null,
    code: new TemplateCode(code, typescript, report),
  };
  file.code.list(root.fragment);
  return file;
}

function textOf(script: AST.Script, name: string): string | null {
  const value = script.attributes.find((a) => a.name === name)?.value;
  const [first] = Array.isArray(value) ? value : [];
  return first?.type === 'Text' ? first.data : null;
}

function startAt(offset: number, report: Report): Start {
  const { line, column } = report.lines.place(offset);
  return { offset, line, column: column + 1 };
}

/**
 * The code of a template. Every piece is parsed and put into the account before anything is read, so one that nobody asks
 * for is noticed. What is asked for is a copy, because a snippet is read once for each place that shows it.
 */
export class TemplateCode {
  private readonly parsed = new Map<string, t.Expression | t.Function['params'] | t.Statement[]>();

  constructor(
    private readonly code: string,
    private readonly typescript: boolean,
    private readonly report: Report,
  ) {}

  expression(place: Code): t.Expression {
    return copy(this.piece(place, 'expression', (text, start) => parseTemplateExpression(text, this.typescript, start)) as t.Expression) ?? t.identifier('undefined');
  }

  /** The names a block gives, read as the parameters of a function. */
  pattern(place: Code): t.LVal {
    const [first] = copy(this.piece(place, 'pattern', (text, start) => parseTemplatePattern(text, this.typescript, start)) as t.Function['params']) ?? [];
    return (first ?? t.identifier('undefined')) as t.LVal;
  }

  /** `{@const x = …}` */
  declaration(place: Code): t.VariableDeclaration | null {
    const [first] = copy(this.piece(place, 'statement', (text, start) => parseTemplateStatements(text, this.typescript, start)) as t.Statement[]) ?? [];
    return t.isVariableDeclaration(first) ? first : null;
  }

  /** The code as it was parsed, for looking at what it uses. */
  *all(): Generator<{ node: t.Node; place: Code }> {
    for (const [key, made] of this.parsed) {
      const [start, end] = key.split(' ')[1]!.split('-').map(Number) as [number, number];
      for (const node of Array.isArray(made) ? made : [made]) yield { node, place: { start, end } };
    }
  }

  private piece<P extends t.Expression | t.Function['params'] | t.Statement[]>(place: Code, kind: string, parse: (text: string, start: Start) => P): P | null {
    const key = `${kind} ${place.start}-${place.end}`;
    const known = this.parsed.get(key);
    if (known) return known as P;
    try {
      const made = parse(this.code.slice(place.start, place.end), startAt(place.start, this.report));
      this.parsed.set(key, made);
      for (const node of Array.isArray(made) ? made : [made]) this.report.list(node);
      return made;
    } catch (error) {
      this.report.lose('svelte-syntax', `This code does not parse: ${(error as Error).message.replace(/\.$/, '')}.`, this.report.lines.at(place, this.report.file));
      return null;
    }
  }

  /** Puts a fragment, the tags and attributes in it and their code into the account. */
  list(fragment: Fragment): void {
    for (const node of fragment.nodes) {
      this.report.listMarkup(node);
      const at = node as unknown as Record<string, Code | Code[] | null | undefined>;
      const code = (...names: string[]): void => names.forEach((n) => at[n] && this.expression(at[n] as Code));
      switch (node.type) {
        case 'IfBlock':
          code('test');
          break;
        case 'EachBlock':
          code('expression', 'key');
          if (node.context) this.pattern(node.context as unknown as Code);
          break;
        case 'AwaitBlock':
          code('expression');
          if (node.value) this.pattern(node.value as unknown as Code);
          if (node.error) this.pattern(node.error as unknown as Code);
          break;
        case 'SnippetBlock':
          for (const p of node.parameters) this.pattern(p as unknown as Code);
          break;
        case 'ConstTag':
          this.declaration(node.declaration as unknown as Code);
          break;
        case 'KeyBlock':
        case 'ExpressionTag':
        case 'HtmlTag':
        case 'RenderTag':
          code('expression');
          break;
        case 'SvelteComponent':
          code('expression');
          break;
        case 'SvelteElement':
          code('tag');
          break;
      }
      if (isTag(node)) node.attributes.forEach((a) => this.listGiven(a as unknown as SvelteNode));
      innerParts(node).forEach((f) => this.list(f));
    }
  }

  private listGiven(given: SvelteNode): void {
    this.report.listMarkup(given);
    const { expression, value } = given as unknown as { expression?: Code | null; value?: true | ValuePart | ValuePart[] };
    if (expression && given.type !== 'LetDirective') this.expression(expression);
    if (expression && given.type === 'LetDirective') this.pattern(expression);
    if (value && value !== true) for (const v of Array.isArray(value) ? value : [value]) if (v.type === 'ExpressionTag') this.expression(v.expression);
  }
}

/** A piece of an attribute's value: text, or code in braces. */
export type ValuePart = { type: 'Text'; data: string; start: number; end: number } | { type: 'ExpressionTag'; expression: Code; start: number; end: number };
