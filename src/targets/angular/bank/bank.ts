import * as t from '@babel/types';

/**
 * A module's template bank on Angular: the markup the module holds outside its components' templates (a table of
 * icons, a helper's returned markup) as `<ng-template>` blocks of one component, `<File>Markup`, which the runtime
 * (runtime.ts, `MarkupBanks`) creates once per application, off the page. Each piece is then a value,
 * `markup(FileMarkup, 'name', { …context })`, that `MorphNode` stamps where React renders it, with no element of its own.
 */

/** One banked template: its name (a template reference variable), the context names it reads, its printed markup. */
export interface BankedTemplate {
  name: string;
  /** `let-` variables, each read from the context key of the same name */
  params: string[];
  /** the markup, printed by the Angular template printer */
  markup: string;
}

/** The bank class's name for a module: its file's base name in PascalCase, then `Markup`, free in the module. */
export function bankName(file: string, taken: ReadonlySet<string>): string {
  const base = (file.split(/[\\/]/).pop() ?? 'module').replace(/\.[^.]+$/, '');
  const pascal = base.replace(/(^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_, _sep: string, c: string) => c.toUpperCase()).replace(/^[0-9]/, (d) => `M${d}`);
  let name = `${pascal}Markup`;
  for (let i = 2; taken.has(name); i++) name = `${pascal}Markup${i}`;
  return name;
}

/** A template string as Angular's `template:` takes it (backslashes, backticks and `${` kept literal). */
export function templateLiteral(markup: string): t.TemplateLiteral {
  const raw = markup.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
  return t.templateLiteral([t.templateElement({ raw, cooked: markup }, true)], []);
}

/**
 * The bank component: `ChangeDetectionStrategy.OnPush`, a template of only `<ng-template>` blocks, one required view
 * query per block, and `templates`, the record the runtime reads them from. `imports`: the components and directives
 * the banked markup uses; `api`: the local name of an `@angular/core` export (the module may shadow one).
 *
 * The bank is declared before the module's data, since that data calls `markup(Bank, …)` as the module loads and a
 * class is not hoisted. A component of the same file the banked markup uses is declared after it, so it is listed
 * as `forwardRef(() => Chip)` (`later`): ngtsc then reads the dependency lazily (`dependencies: () => [Chip]`), and
 * TypeScript sees no use before declaration.
 */
export function bankClass(className: string, templates: BankedTemplate[], imports: { name: string; later: boolean }[], api: (name: string) => string, bankInterface: string): t.ClassDeclaration {
  const blocks = templates.map((tpl) => `<ng-template #${tpl.name}${tpl.params.map((p) => ` let-${p}="${p}"`).join('')}>${tpl.markup}</ng-template>`).join('\n');
  const meta: t.ObjectProperty[] = [t.objectProperty(t.identifier('changeDetection'), t.memberExpression(t.identifier(api('ChangeDetectionStrategy')), t.identifier('OnPush')))];
  const listed = [...imports].sort((a, b) => a.name.localeCompare(b.name)).map((i) => (i.later ? t.callExpression(t.identifier(api('forwardRef')), [t.arrowFunctionExpression([], t.identifier(i.name))]) : t.identifier(i.name)));
  if (listed.length) meta.push(t.objectProperty(t.identifier('imports'), t.arrayExpression(listed)));
  meta.push(t.objectProperty(t.identifier('template'), templateLiteral(blocks)));
  const klass = t.classDeclaration(t.identifier(className), null, t.classBody(bankMembers(templates.map((tpl) => tpl.name), api)), [t.decorator(t.callExpression(t.identifier(api('Component')), [t.objectExpression(meta)]))]);
  asBank(klass, bankInterface);
  return klass;
}

/** A bank's members: one required view query per template (`private readonly ok = viewChild.required<…>('ok')`), and `templates`. */
export function bankMembers(names: string[], api: (name: string) => string): t.ClassProperty[] {
  const templateRef = t.tsTypeReference(t.identifier(api('TemplateRef')), t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier('object'))]));
  const members: t.ClassProperty[] = names.map((name) => {
    const query = t.callExpression(t.memberExpression(t.identifier(api('viewChild')), t.identifier('required')), [t.stringLiteral(name)]);
    query.typeParameters = t.tsTypeParameterInstantiation([t.cloneNode(templateRef, true)]);
    const p = t.classProperty(t.identifier(name), query);
    p.accessibility = 'private';
    p.readonly = true;
    return p;
  });
  const record = t.classProperty(t.identifier('templates'), t.objectExpression(names.map((name) => t.objectProperty(t.identifier(name), t.memberExpression(t.thisExpression(), t.identifier(name))))));
  record.readonly = true;
  return [...members, record];
}

/** The bank's `implements` and its doc comment. */
export function asBank(klass: t.ClassDeclaration, bankInterface: string): void {
  klass.implements = [t.tsExpressionWithTypeArguments(t.identifier(bankInterface))];
  t.addComment(klass, 'leading', '* Markup this file holds outside its components, as templates its values name (see markup-node.directive.ts). ', false);
}

/** A piece of banked markup as a value: `markup(Bank, 'name', { a, b })`, with React's key when it had one. */
export function markupValue(markupFn: string, bank: string, name: string, context: string[], key?: t.Expression): t.CallExpression {
  const ctx = t.objectExpression(context.map((c) => t.objectProperty(t.identifier(c), t.identifier(c), false, true)));
  return t.callExpression(t.identifier(markupFn), [t.identifier(bank), t.stringLiteral(name), ctx, ...(key ? [key] : [])]);
}
