import * as t from '@babel/types';
import { resolveLocal } from '../../../analyzer/deps.js';
import { attributeOf, valueOfAttribute, viewOf } from '../elements/file.js';
import type { NativeContext } from '../plan.js';
import { libraryOf, NOTES, RADIX } from './table.js';
import { exportsOf, gives } from './takes.js';
import { hasName } from './installed.js';
import { runsAnywhere } from './scanned.js';
import { isSheet } from '../../../analyzer/sheets.js';

/** A name of a library, as an import or a re-export writes it: `local` is the name on the other side of `as`. */
interface Name {
  local: string;
  /** `default`, or `*` for all of it */
  wanted: string;
  isType: boolean;
}

type Statement = t.ImportDeclaration | t.ExportNamedDeclaration;

/** A statement of which some names come from elsewhere, or from nowhere. */
interface Rewrite {
  statement: Statement;
  /** names that are taken out of it */
  gone: Set<string>;
  /** what is imported or passed on in their place */
  made: { local: string; from: string; wanted: string; isType: boolean }[];
}

interface Written {
  rewrites: Rewrite[];
  /** names that `Missing` stands for */
  missing: string[];
  /** types of a library that its helper has no name for */
  types: { local: string; piece: string; part: string | null }[];
  /** `DialogPrimitive.DialogProps`, by the reference to it */
  members: { node: t.TSTypeReference; piece: string; part: string | null; name: string }[];
  /** `import('recharts')` of what has no native form */
  loads: t.CallExpression[];
  /** icons of a web package, which are drawn by lib-icons under the name they had */
  icons: { local: string; from: string; wanted: string; isPassedOn: boolean }[];
  /** `import('react-icons/fa')` */
  iconLoads: t.CallExpression[];
}

const written = new WeakMap<NativeContext, Written>();

/** The helper a name of a library is in, with its name there: `{ Dialog }` of `radix-ui` is all of lib-dialog. */
export function helperOf(from: string, name: string): { piece: string; name: string } | null {
  if (from === 'radix-ui') {
    const found = Object.values(RADIX).find(([one]) => one === name);
    return found ? { piece: found[1], name: '*' } : null;
  }
  const library = libraryOf(from);
  if (library?.kind !== 'helper') return null;
  return { piece: library.moved?.[name] ?? library.piece, name };
}

const isLocal = (ctx: NativeContext, from: string): boolean => from.startsWith('.') || resolveLocal(ctx.file, from, ctx.project) !== null;
const nameOf = (node: t.Identifier | t.StringLiteral): string => (t.isIdentifier(node) ? node.name : node.value);

/** What of react-dom is no part of a page: the form around a component, and the old name of a hook of React. */
const REACT_DOM: Readonly<Record<string, { name: string } & ({ piece: string } | { from: string })>> = {
  useFormStatus: { piece: 'form-scope', name: 'useFormStatus' },
  FormStatus: { piece: 'form-scope', name: 'FormStatus' },
  useFormState: { from: 'react', name: 'useActionState' },
};

/** Decides what every module that is imported, passed on or loaded becomes, and says what has no native form. */
export function readImports(ctx: NativeContext): void {
  const all: Written = { rewrites: [], missing: [], types: [], members: [], loads: [], icons: [], iconLoads: [] };
  written.set(ctx, all);
  for (const statement of ctx.ast.program.body) {
    if (t.isImportDeclaration(statement)) {
      const names = statement.specifiers.map((s): Name => ({
        local: s.local.name,
        wanted: t.isImportSpecifier(s) ? nameOf(s.imported) : t.isImportDefaultSpecifier(s) ? 'default' : '*',
        isType: statement.importKind === 'type' || (t.isImportSpecifier(s) && s.importKind === 'type'),
      }));
      if (!isLocal(ctx, statement.source.value)) moduleOf(ctx, all, statement, statement.source.value, names);
    } else if (t.isExportNamedDeclaration(statement) && statement.source) {
      const names = statement.specifiers.map((s): Name => ({
        local: nameOf(s.exported),
        wanted: t.isExportSpecifier(s) ? s.local.name : t.isExportNamespaceSpecifier(s) ? '*' : 'default',
        isType: statement.exportKind === 'type' || (t.isExportSpecifier(s) && s.exportKind === 'type'),
      }));
      if (!isLocal(ctx, statement.source.value)) moduleOf(ctx, all, statement, statement.source.value, names);
    } else if (t.isExportAllDeclaration(statement) && !isLocal(ctx, statement.source.value)) whole(ctx, statement, statement.source.value);
  }
  loadsOf(ctx, all);
}

/** `export * from 'lucide-react'` */
function whole(ctx: NativeContext, statement: t.ExportAllDeclaration, from: string): void {
  const library = libraryOf(from);
  if (library?.kind === 'package') ctx.imports.set(from, library.to);
  else if (library?.kind === 'helper') ctx.imports.set(from, ctx.helperPath(library.piece));
  else if (library?.kind === 'icons') ctx.report('native-library', 'error', `"${from}" is drawn icon by icon on a phone, so it cannot be passed on as a whole: name the icons.`, statement);
  else if (library?.kind === 'none') ctx.report('native-library', 'error', `${noForm(from, library.looked)}: nothing of it can be passed on.`, statement);
}

function moduleOf(ctx: NativeContext, all: Written, statement: Statement, from: string, names: Name[]): void {
  const rewrite: Rewrite = { statement, gone: new Set(), made: [] };
  const move = (name: Name, to: string, wanted: string): void => {
    rewrite.gone.add(name.local);
    rewrite.made.push({ local: name.local, from: to, wanted, isType: name.isType });
  };
  const absent = (name: Name, what: string, looked: string): void => {
    if (t.isImportDeclaration(statement) && absentName(ctx, name.local, noForm(what, looked), statement)) {
      rewrite.gone.add(name.local);
      all.missing.push(name.local);
    } else if (!t.isImportDeclaration(statement)) ctx.report('native-library', 'error', `${noForm(what, looked)}: \`${name.local}\` is nothing on a phone.`, statement);
  };
  const isPassedOn = !t.isImportDeclaration(statement);
  const drawn = (name: Name): void => {
    rewrite.gone.add(name.local);
    all.icons.push({ local: name.local, from, wanted: name.wanted, isPassedOn });
  };
  const values = names.filter((n) => !n.isType);
  const library = libraryOf(from);
  if (from === 'radix-ui') {
    for (const name of names) {
      const piece = helperOf(from, name.wanted)?.piece;
      if (piece) {
        move(name, ctx.helperPath(piece), '*');
        if (!name.isType) note(ctx, piece, statement);
      } else if (!name.isType) absent(name, `${from} (${name.wanted})`, '@rn-primitives and a part of its own');
    }
  } else if (library?.kind === 'icons') {
    for (const name of names) {
      if (name.isType || (!isPassedOn && isTypeOnly(ctx, name.local))) {
        if (/^[A-Z]/.test(name.wanted) && !isPassedOn) move({ ...name, isType: true }, ctx.helperPath('lib-icons'), /Props$/.test(name.wanted) ? 'IconProps' : 'NativeIcon');
      } else if (isIconName(name.wanted) && (isPassedOn || isUsed(ctx, name.local))) drawn(name);
    }
    if (from.startsWith('@fortawesome')) unmoved(ctx, names);
    clothed(ctx, names);
  } else if (!library) unknown(ctx, statement, from, values);
  else if (library.kind === 'none') {
    // an import for its effect alone (`swiper/css`) would load a module a phone does not have
    if (!names.length) {
      ctx.imports.set(from, null);
      ctx.report('native-library', 'warning', `${noForm(from, library.looked)}: this import is left out.`, statement);
    }
    for (const name of values) absent(name, from, library.looked);
  } else if (library.kind === 'kept') {
    for (const name of names) {
      const own = from === 'react-dom' ? REACT_DOM[name.wanted] : undefined;
      if (own) move(name, 'piece' in own ? ctx.helperPath(own.piece) : own.from, own.name);
    }
    for (const name of values) if (library.without?.[name.wanted]) ctx.report('native-library', 'error', `\`${name.wanted}\` of "${from}" asks for a browser: ${library.without[name.wanted]}.`, statement);
  } else if (library.kind === 'package') {
    for (const name of values) {
      if (!library.has || /^(?:default|\*)$/.test(name.wanted) || library.has(name.wanted) || (!isPassedOn && !isUsed(ctx, name.local))) continue;
      if (library.icons && isIconName(name.wanted) && hasName(ctx.file, from, name.wanted)) drawn(name);
      else absent(name, `${from} (${name.wanted})`, `the same name in ${library.to}`);
    }
    for (const name of names) if (library.types?.[name.wanted] && (name.isType || (!isPassedOn && isTypeOnly(ctx, name.local)))) move({ ...name, isType: true }, library.to, library.types[name.wanted] ?? name.wanted);
    ctx.imports.set(from, library.to);
    if (library.says && values.length) ctx.report('native-library', 'info', library.says, statement);
  } else {
    for (const name of names) {
      const moved = library.moved?.[name.wanted];
      const less = !name.isType && isUsed(ctx, name.local) ? library.less?.[name.wanted] : undefined;
      if (less) ctx.report('native-library', 'warning', `\`${name.wanted}\` of "${from}": ${less}.`, statement);
      if (moved) move(name, ctx.helperPath(moved), name.wanted);
      else if (name.wanted === '*' || gives(library.piece, name.wanted)) continue;
      else if (!name.isType) absent(name, `${from} (${name.wanted})`, library.looked ?? `the ${library.piece} helper, which has ${[...exportsOf(library.piece)].sort().join(', ')}`);
      else if (t.isImportDeclaration(statement)) {
        rewrite.gone.add(name.local);
        all.types.push({ local: name.local, piece: library.piece, part: partOfType(from, library.piece, name.wanted) });
        if (!partOfType(from, library.piece, name.wanted)) noType(ctx, from, name.wanted, statement);
      }
    }
    ctx.imports.set(from, ctx.helperPath(library.piece));
    if (values.length) note(ctx, library.piece, statement);
    if (/^lib-(?:sonner|hot-toast)$/.test(library.piece)) dressed(ctx, library.piece, names);
    if (t.isImportDeclaration(statement)) for (const name of names) if (name.wanted === '*') membersOf(ctx, all, name.local, from, library.piece);
  }
  if (rewrite.gone.size) all.rewrites.push(rewrite);
}

/** `looked` is what was considered, or `nothing: why` when there is nothing to look for. */
const noForm = (what: string, looked: string): string => (looked.startsWith('nothing: ') ? `"${what}" has no native form, as ${looked.slice('nothing: '.length)}` : `"${what}" has no native form here (the nearest is ${looked})`);

function note(ctx: NativeContext, piece: string, at: t.Node): void {
  const said = NOTES[piece];
  if (said) ctx.report('native-library', said.severity, said.says, at);
}

/** A package no table knows may be plain JavaScript or may ask for a page: its code says so when it is installed, or else a person has to. */
function unknown(ctx: NativeContext, statement: Statement, from: string, names: Name[]): void {
  if (isSheet(from)) return;
  // a type can be imported without saying that it is one, and is nothing when the app runs
  const values = t.isImportDeclaration(statement) ? names.filter((n) => isUsed(ctx, n.local) && !isTypeOnly(ctx, n.local)) : names;
  if (!values.length || runsAnywhere(ctx.file, from, values.map((n) => n.wanted))) return;
  const drawn = values.filter((v) => viewOf(ctx).elements.some((e) => e.name === v.local || e.name.startsWith(`${v.local}.`)));
  for (const { local } of drawn) ctx.report('native-library', 'warning', `Nothing is known of "${from}": <${local}> only works on a phone if the package is made for React Native.`, statement);
  const called = values.filter((v) => !drawn.includes(v)).map((v) => `\`${v.local}\``);
  if (called.length) ctx.report('native-library', 'warning', `Nothing is known of "${from}": ${called.join(', ')} only ${called.length > 1 ? 'work' : 'works'} on a phone if the package asks for nothing only a browser has.`, statement);
}

/** Says what has no native form where it is used; true when it is only drawn, so that a stand-in can take its place. */
function absentName(ctx: NativeContext, local: string, message: string, statement: t.Node): boolean {
  // what is imported and not used is left out of the output
  if (!isUsed(ctx, local)) return false;
  const drawn = viewOf(ctx).elements.filter((e) => e.name === local);
  for (const element of drawn) ctx.report('native-library', 'error', `${message}: <${local}> shows only what is inside it. Use a React Native component in its place.`, element.node);
  if (drawn.length && isOnlyDrawn(ctx, local)) return true;
  ctx.report('native-library', 'error', `${message}: the code that uses \`${local}\` does not run on a phone.`, statement);
  return false;
}

/** `PlusIcon`, `FaUser`; not `IconContext`, which says how icons are drawn, nor `library`, which holds them. */
const isIconName = (name: string): boolean => /^(?:default|\*)$/.test(name) || (/^[A-Z]/.test(name) && !/(?:Context|Provider)$/.test(name) && !/^(?:GenIcon|DefaultContext)$/.test(name));

/** Whether the source uses an imported name for its type alone, without having said so. */
function isTypeOnly(ctx: NativeContext, local: string): boolean {
  const uses = viewOf(ctx).program.scope.getBinding(local)?.referencePaths ?? [];
  return uses.length > 0 && uses.every((use) => /^TS(?:TypeReference|QualifiedName|ExpressionWithTypeArguments|TypeQuery)$/.test(use.parent.type));
}

/** `<FontAwesomeIcon spin>`: what a class of its stylesheet does is not in the drawing. */
function unmoved(ctx: NativeContext, names: Name[]): void {
  for (const { node, name } of viewOf(ctx).elements) {
    if (!names.some((n) => n.local === name)) continue;
    for (const one of node.openingElement.attributes) {
      const prop = t.isJSXAttribute(one) && t.isJSXIdentifier(one.name) ? one.name.name : '';
      if (/^(?:spin|spinPulse|spinReverse|pulse|beat|beatFade|bounce|fade|flash|shake|border|pull|rotation|flip|rotateBy|inverse|listItem|swapOpacity|fixedWidth)$/.test(prop)) ctx.report('native-library', 'warning', `\`${prop}\` of <${name}> does nothing here: it is a class of the stylesheet of Font Awesome, which a phone does not read. Write it as a class or a style of your own.`, one);
    }
  }
}

/** `<IconContext.Provider value={{ className: 'text-red-500' }}>`: the classes come to an icon inside the package, where nothing reads them. */
function clothed(ctx: NativeContext, names: Name[]): void {
  for (const { node, name } of viewOf(ctx).elements) {
    const [first, member] = name.split('.');
    if (member !== 'Provider' || !names.some((n) => n.local === first)) continue;
    const value = attributeOf(node, 'value');
    const given = value && valueOfAttribute(value);
    if (t.isObjectExpression(given) && given.properties.some((p) => t.isObjectProperty(p) && t.isIdentifier(p.key, { name: 'className' }))) ctx.report('native-library', 'warning', `\`className\` in the value of <${name}> does nothing here: write \`size\` and \`color\`, or put the classes on the icons.`, value);
  }
}

/** `toast('Saved', { className: 'bg-black' })`: the look of a toast that is given to a call, where nothing reads classes. */
function dressed(ctx: NativeContext, piece: string, names: Name[]): void {
  const { program } = viewOf(ctx);
  const say = (options: t.Node): void => {
    t.traverseFast(options, (node) => {
      const name = t.isObjectProperty(node) && t.isIdentifier(node.key) ? node.key.name : '';
      if (/^(?:className|classNames)$/.test(name)) ctx.report('native-library', 'warning', `\`${name}\` of a toast does nothing here: nothing reads classes where it is given. Write its look as a \`style\`.`, node);
      else if (name === 'style' && piece === 'lib-sonner') ctx.report('native-library', 'warning', 'The `style` of a toast goes to sonner-native as it is, which reads the names and values of React Native: `backgroundColor`, and numbers without `px`.', node);
    });
  };
  for (const { local } of names) {
    for (const { parentPath: used } of program.scope.getBinding(local)?.referencePaths ?? []) {
      const call = used?.isMemberExpression() ? used.parentPath : used;
      if (call?.isCallExpression()) for (const one of call.node.arguments) if (t.isObjectExpression(one)) say(one);
      if (used?.isJSXOpeningElement()) for (const one of used.node.attributes) if (piece === 'lib-hot-toast' && t.isJSXAttribute(one) && t.isJSXIdentifier(one.name, { name: 'toastOptions' }) && one.value) say(one.value);
    }
  }
}

const isUsed = (ctx: NativeContext, local: string): boolean => viewOf(ctx).program.scope.getBinding(local)?.referenced ?? false;

/** Whether a name is used as `<Name>` and nowhere else, so that another component can stand in for it. */
function isOnlyDrawn(ctx: NativeContext, local: string): boolean {
  let only = true;
  t.traverseFast(ctx.ast.program, (node) => {
    if (t.isImportDeclaration(node) || t.isImportSpecifier(node) || t.isImportDefaultSpecifier(node) || t.isImportNamespaceSpecifier(node)) return;
    const uses = (child: unknown): boolean => t.isIdentifier(child as t.Node, { name: local });
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child: unknown = Reflect.get(node, key);
      if ((Array.isArray(child) ? (child as unknown[]) : [child]).some(uses)) only = false;
    }
  });
  return only;
}

/** `DropdownMenuCheckboxItemProps`: what the part takes, so its type is read from the part. Null when it is no part's. */
function partOfType(from: string, piece: string, name: string): string | null {
  const base = /^(\w+)Props$/.exec(name)?.[1];
  if (!base) return null;
  const library = Object.values(RADIX).find(([, one]) => one === piece)?.[0] ?? '';
  const short = /^@radix-ui\//.test(from) && base.startsWith(library) ? base.slice(library.length) || 'Root' : base;
  return [base, short].find((one) => exportsOf(piece).has(one)) ?? null;
}

function noType(ctx: NativeContext, from: string, name: string, at: t.Node): void {
  ctx.report('native-library', 'warning', `The type \`${name}\` of "${from}" has no counterpart here: it stands as \`any\`, so what it described is no longer checked.`, at);
}

/** `DialogPrimitive.DialogProps`, of a library that is imported whole */
function membersOf(ctx: NativeContext, all: Written, local: string, from: string, piece: string): void {
  t.traverseFast(ctx.ast.program, (node) => {
    if (!t.isTSTypeReference(node) || !t.isTSQualifiedName(node.typeName) || !t.isIdentifier(node.typeName.left, { name: local })) return;
    const { name } = node.typeName.right;
    if (gives(piece, name)) return;
    const part = partOfType(from, piece, name);
    all.members.push({ node, piece, part, name });
    if (!part) noType(ctx, from, name, node);
  });
}

/** `import('recharts')`, as `lazy` and `dynamic` ask for it. */
function loadsOf(ctx: NativeContext, all: Written): void {
  t.traverseFast(ctx.ast.program, (node) => {
    if (!t.isCallExpression(node) || !t.isImport(node.callee) || !t.isStringLiteral(node.arguments[0])) return;
    const from = node.arguments[0].value;
    if (isLocal(ctx, from)) return;
    const library = libraryOf(from);
    if (!library && runsAnywhere(ctx.file, from, ['*'])) return;
    if (!library) ctx.report('native-library', 'warning', `Nothing is known of "${from}": what is loaded here only works on a phone if the package is made for React Native, or asks for nothing only a browser has.`, node);
    else if (library.kind === 'package') ctx.imports.set(from, library.to);
    else if (library.kind === 'helper') {
      ctx.imports.set(from, ctx.helperPath(library.piece));
      note(ctx, library.piece, node);
    } else if (library.kind === 'icons') all.iconLoads.push(node);
    else if (library.kind === 'none' || from === 'radix-ui') {
      ctx.report('native-library', 'error', `${noForm(from, library.kind === 'none' ? library.looked : 'its parts, which are imported one by one')}: what is loaded here shows only what is inside it. Use a React Native component in its place.`, node);
      all.loads.push(node);
    }
  });
}

/** Writes the statements again without the names that moved, and declares those where they are now. */
export function writeImports(ctx: NativeContext): void {
  const all = written.get(ctx);
  if (!all) return;
  const { body } = ctx.ast.program;
  for (const { statement, gone, made } of all.rewrites) {
    const isImport = t.isImportDeclaration(statement);
    const added = joined(made.map(({ local, from, wanted, isType }) => (isImport ? importOf(local, from, wanted, isType) : passOn(local, from, wanted, isType))));
    if (isImport) statement.specifiers = statement.specifiers.filter((s) => !gone.has(s.local.name));
    else statement.specifiers = statement.specifiers.filter((s) => !gone.has(nameOf(s.exported)));
    // a declaration with nothing left in it would be an import for its effect alone
    if (statement.specifiers.length) body.splice(body.indexOf(statement), 0, ...added);
    else body.splice(body.indexOf(statement), 1, ...added);
  }
  if (all.missing.length) {
    const stand = ctx.helper('lib-missing', 'Missing');
    ctx.prelude.module.push(...all.missing.map((local) => t.variableDeclaration('const', [t.variableDeclarator(t.identifier(local), t.identifier(stand))])));
  }
  for (const { local, from, wanted, isPassedOn } of all.icons) {
    const web = t.identifier(ctx.use(from, wanted, { as: `${local === 'default' ? 'Icon' : local}Web` }));
    const icon = t.callExpression(t.identifier(ctx.helper('lib-icons', wanted === '*' ? 'iconsOf' : 'iconOf')), [web]);
    const made = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(local), icon)]);
    if (!isPassedOn) ctx.prelude.module.push(made);
    else body.push(local === 'default' ? t.exportDefaultDeclaration(icon) : t.exportNamedDeclaration(made));
  }
  for (const node of all.iconLoads) Object.assign(node, t.callExpression(t.memberExpression(t.callExpression(node.callee, node.arguments), t.identifier('then')), [t.identifier(ctx.helper('lib-icons', 'iconsOf'))]));
  const typeOf = (piece: string, part: string | null): t.TSType =>
    part === null
      ? t.tsAnyKeyword()
      : t.tsTypeReference(t.identifier(ctx.use('react', 'ComponentProps', { type: true })), t.tsTypeParameterInstantiation([t.tsTypeQuery(t.identifier(ctx.helper(piece, part, { type: true })))]));
  for (const { local, piece, part } of all.types) ctx.prelude.module.push(t.tsTypeAliasDeclaration(t.identifier(local), null, typeOf(piece, part)));
  for (const { node, piece, part } of all.members) Object.assign(node, typeOf(piece, part));
  for (const node of all.loads) Object.assign(node, t.callExpression(t.identifier(ctx.helper('lib-missing', 'missingModule')), []));
}

/** The names of one module in one statement; what is all of a module has a statement of its own. */
function joined(statements: Statement[]): Statement[] {
  const named = new Map<string, Statement>();
  return statements.filter((statement) => {
    const [only] = statement.specifiers;
    if (!t.isImportSpecifier(only) && !t.isExportSpecifier(only)) return true;
    const key = `${statement.source?.value} ${t.isImportDeclaration(statement) ? statement.importKind : statement.exportKind}`;
    const first = named.get(key);
    if (!first) return !!named.set(key, statement);
    (first.specifiers as t.Node[]).push(only);
    return false;
  });
}

function importOf(local: string, from: string, wanted: string, isType: boolean): t.ImportDeclaration {
  const name = t.identifier(local);
  const made = t.importDeclaration([wanted === '*' ? t.importNamespaceSpecifier(name) : wanted === 'default' ? t.importDefaultSpecifier(name) : t.importSpecifier(name, t.identifier(wanted))], t.stringLiteral(from));
  if (isType) made.importKind = 'type';
  return made;
}

function passOn(local: string, from: string, wanted: string, isType: boolean): t.ExportNamedDeclaration {
  const name = t.identifier(local);
  const made = t.exportNamedDeclaration(null, [wanted === '*' ? t.exportNamespaceSpecifier(name) : t.exportSpecifier(t.identifier(wanted), name)], t.stringLiteral(from));
  if (isType) made.exportKind = 'type';
  return made;
}
