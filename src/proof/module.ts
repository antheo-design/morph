import * as t from '@babel/types';
import type { At, FormUnit, Unread } from '../form/types.js';
import { type Bench, sameValue, says } from './bench.js';
import { isMoving } from './follow.js';
import { Facts } from './facts.js';
import { isUse, walk } from './forms.js';
import { isPackage, samePath } from './libraries.js';
import { usedNames } from './names.js';
import { componentsIn } from './uses.js';
import { moduleNames, type Owner } from './project.js';
import { quote } from './say.js';
import { type Declaration, declared, type Scope, type UnitScope } from './scope.js';
import { type Found, OK, open } from './sheet.js';

/**
 * Compares what a component or hook uses from outside itself: the constants and helpers of its file, its imports, style
 * sheets, and code the file runs when it is loaded. What a reader could not read is reported here too, since nothing
 * that depends on it can be proved.
 */
export class ModuleCheck {
  constructor(private readonly b: Bench) {}

  check(): void {
    const { link, sheet } = this.b;
    const [a, b] = [link.a.scope.file, link.b.scope.file];
    this.unread(a, link.a.scope.of, 'react');
    this.unread(b, link.b.scope.of, 'output');
    this.names(a, b);
    this.sideEffects(a, b);
    this.imports();
    const css = (f: UnitScope): string[] => f.unit.styles.map((s) => `${s.scoped ? 'scoped ' : ''}${s.css.replace(/\s+/g, ' ').trim()}`).sort();
    if (css(a).join() !== css(b).join()) {
      const { react, output } = says(this.b);
      const own = b.unit.styles[0] ?? a.unit.styles[0]!;
      sheet.check({ id: 'module/styles', about: 'style', what: 'the style sheets written in the file are the same', output: b.unit.styles[0]?.at, react: a.unit.styles[0]?.at }, () =>
        open(`${own === b.unit.styles[0] ? output : react} has a style sheet of its own, and the checker does not read what its rules change.`),
      );
    }
  }

  // ---- constants and helpers ----

  /** Everything of the module level that code uses, and what that uses in turn. */
  private used(file: UnitScope, of: Owner): Declaration[] {
    const out: Declaration[] = [];
    const add = (own: string, inside: UnitScope): void => {
      const d = inside.declaration(own);
      if (!d || out.some((o) => o.home === d.home && o.own === d.own)) return;
      out.push(d);
      walk(d.node ?? d.statement, (n, parent) => {
        if (t.isIdentifier(n) && isUse(n, parent)) add(n.name, d.home);
      });
    };
    for (const n of usedNames(of)) if (!of.names.has(n)) add(n, file);
    return out;
  }

  /**
   * Under one name, both sides hold the same. Everywhere else a name both sides use is taken to be one thing, so this
   * compares all that goes by it, also what this component does not name itself: code of a component or helper that was
   * read in place uses the names of its own file.
   */
  private names(a: UnitScope, b: UnitScope): void {
    const { sheet, link, kit, project } = this.b;
    const [as, bs] = [this.used(a, link.a.scope.of), this.used(b, link.b.scope.of)];
    for (const name of new Set([...as, ...bs].map((d) => d.name))) {
      const [xs, ys] = [project.react.declarations(name), project.output.declarations(name)];
      if (!xs.length || !ys.length) {
        const [x, y] = [xs[0], ys[0]];
        sheet.check({ id: `module/${name}`, about: 'module', what: `\`${(x ?? y)!.own}\` changes nothing that is not compared elsewhere`, react: x?.statement, output: y?.statement }, () => (kit.by('compared-where-used'), OK));
      }
      const mine = (d: Declaration, all: readonly Declaration[]): boolean => all.some((o) => o.home === d.home && o.own === d.own);
      for (const x of xs) {
        for (const y of ys) {
          sheet.check({ id: `module/${name}`, about: 'module', what: `\`${x.own}\` holds the same`, react: x.node ?? x.statement, output: y.node ?? y.statement }, () => {
            const same = this.sameHolding(x, y);
            // where only one side uses it, what it does shows in the places that do
            return same.ok || (mine(x, as) && mine(y, bs)) ? same : { ...same, sure: false };
          });
        }
      }
    }
  }

  private sameHolding(x: Declaration, y: Declaration): Found {
    const { react, output } = says(this.b);
    if (x.own !== y.own) this.b.kit.by('same-role');
    if (moduleNames(x.node ?? x.statement, x.home) === moduleNames(y.node ?? y.statement, y.home)) return OK;
    if (!x.node || !y.node) return open(`\`${x.own}\` is not written the same way in ${react} and ${output}, and it can change.`);
    return this.sameThing(x, y);
  }

  /** Two constants or helpers written in different ways: the same when they give the same. */
  private sameThing(x: Declaration, y: Declaration): Found {
    const { items, comparer } = this.b;
    const { react, output } = says(this.b);
    const [sa, sb] = [x.home.outside, y.home.outside];
    if (isMoving(x.node!, sa) || isMoving(y.node!, sb)) return open(`\`${x.own}\` holds a value that is another one each time, and it is not worked out with the same code.`);
    const value = (e: Declaration, s: Scope) => {
      const node = t.isFunctionDeclaration(e.node) ? t.functionExpression(null, e.node.params as t.FunctionParameter[], e.node.body, e.node.generator, e.node.async) : e.node!;
      return items.value(node as t.Expression, items.start(s));
    };
    const [v, w] = [value(x, sa), value(y, sb)];
    const link = this.b.link;
    this.b.link = comparer.link(sa, sb);
    try {
      return sameValue(this.b, v, w, Facts.none, () => `\`${x.own}\` is ${quote(v)} in ${react} and ${quote(w)} in ${output}`, x.node, y.node);
    } finally {
      this.b.link = link;
    }
  }

  // ---- what loading the file does ----

  private sideEffects(a: UnitScope, b: UnitScope): void {
    const { sheet } = this.b;
    const { react, output } = says(this.b);
    const [as, bs] = [a, b].map((f) => f.unit.module.filter((s) => !declared(s).length && !isDisplayName(s) && !t.isTypeScript(s) && !t.isEmptyStatement(s) && !t.isExportNamedDeclaration(s))) as [t.Statement[], t.Statement[]];
    for (let i = 0; i < Math.max(as.length, bs.length); i++) {
      const [x, y] = [as[i], bs[i]];
      sheet.check({ id: `module/loading ${i}`, about: 'module', what: 'loading the file does the same', react: x, output: y }, () => {
        if (x && y && moduleNames(x, a) === moduleNames(y, b)) return OK;
        return open(x && y ? 'the files do not run the same code when they are loaded.' : `${x ? react : output} runs code here when the file is loaded; ${x ? output : react} does not.`);
      });
    }
    const loaded = (f: UnitScope): string[] => f.unit.imports.filter((i) => i.imported === '' && !i.typeOnly).map((i) => i.from);
    const [la, lb] = [loaded(a), loaded(b)];
    const same = (p: string, q: string): boolean => p === q || (!isPackage(p) && !isPackage(q) && samePath(p, q));
    for (const [own, others, who, not] of [[la, lb, react, output], [lb, la, output, react]] as const) {
      for (const path of own) {
        const met = others.some((o) => same(o, path));
        if (met && who === output) continue;
        sheet.check({ id: `imports/${path}`, about: 'imports', what: `\`${path}\` is loaded on both sides` }, () => (met ? OK : open(`${who} loads \`${path}\`; ${not} does not.`)));
      }
    }
  }

  // ---- what is taken for granted ----

  private imports(): void {
    const { sheet, project, link, kit } = this.b;
    const { file, of } = link.b.scope;
    const used = usedNames(of);
    const shown = new Set(componentsIn(of).map((n) => n.split('.')[0]!));
    for (const m of project.imports.get(file) ?? []) {
      if (!used.has(m.output.local) && !shown.has(m.output.local)) continue;
      sheet.check({ id: `imports/${m.output.local}`, about: 'imports', what: `\`${m.output.local}\` comes from the same place` }, () => (m.by && kit.by(m.by), OK));
      if (m.trusted) sheet.outside.add(`\`${m.react.from}\` and \`${m.output.from}\` do the same under the same names.`);
      else if (isPackage(m.react.from)) sheet.outside.add(`The inside of \`${m.react.from}\`, which both sides import.`);
      else if (!project.react.file(m.react.from, link.a.scope.file)) sheet.outside.add(`\`${m.react.local}\` from \`${m.react.from}\`: both sides import it, and its React file was not handed in.`);
    }
  }

  private unread(file: UnitScope, of: Owner, side: 'react' | 'output'): void {
    const { sheet } = this.b;
    const mine = belongsTo(of, file.unit);
    file.unit.unread.filter(mine).forEach((u, i) => {
      sheet.check({ id: `unread/${side} ${i}`, about: 'module', what: 'everything in the file was read', [side]: u.at }, () => open(`${file.says} has code that was not read: ${u.message}`));
    });
    for (const u of (file.unit.trusted ?? []).filter(mine)) sheet.outside.add(`${u.message} (${u.at.file}:${u.at.line})`);
  }
}

/** What stands in a component or hook, or in none of the file's. */
function belongsTo(of: Owner, unit: FormUnit): (u: Unread) => boolean {
  const others = [...unit.components, ...unit.hooks].filter((o) => o !== of);
  return (u) => holds(of.at, u.at) || !others.some((o) => holds(o.at, u.at));
}

/** Whether a component or hook has code of its own that no reader could read, so that what is not seen in it may still be there. */
export const hasUnread = (of: Owner, unit: FormUnit): boolean => unit.unread.some((u) => holds(of.at, u.at));

const holds = (big: At, small: At): boolean => (big.line < small.line || (big.line === small.line && big.column <= small.column)) && (big.endLine > small.endLine || (big.endLine === small.endLine && big.endColumn >= small.endColumn));

/** `Button.displayName = 'Button'` names a component for the developer tools. */
const isDisplayName = (s: t.Statement): boolean =>
  t.isExpressionStatement(s) && t.isAssignmentExpression(s.expression) && t.isMemberExpression(s.expression.left) && t.isIdentifier(s.expression.left.property, { name: 'displayName' });
