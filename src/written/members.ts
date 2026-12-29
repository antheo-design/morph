import * as t from '@babel/types';
import { resolveLocal, type Project } from '../analyzer/deps.js';
import { parseSource, traverse } from '../analyzer/parse.js';
import { isDrawn } from '../ir/lower.js';
import type { GraphNode } from '../pipeline.js';
import { changed, type Change } from './changes.js';
import { declaredIn, importedNames, nameOf, pathBetween } from './exports.js';

/**
 * Parts of a component that are written where it is given them, as components of their own (ir/compounds.ts has the rest):
 *
 *     Tabs.Tab = memo(function Tab(props) { … });            const Tab = memo(function Tab(props) { … }); Tabs.Tab = Tab;
 *     const Card = { Root, Body: (props) => <p>…</p> }       const CardBody = (props) => <p>…</p>; const Card = { Root, Body: CardBody }
 */
export function membersOut(nodes: readonly GraphNode[], project: Project): { nodes: GraphNode[]; project: Project } | null {
  const lifted = nodes.map((node) => withChanges(node, isSource(node) ? apart(node.code, node.file) : []));
  const out = byNameOut(lifted, project);
  if (out.every((node, i) => node === nodes[i])) return null;
  const rewritten = new Map(project.rewritten);
  out.forEach((node, i) => node !== nodes[i] && rewritten.set(node.file, node.code));
  return { nodes: out, project: { ...project, rewritten } };
}

const isSource = (node: GraphNode): boolean => !node.css && !node.data;
const withChanges = (node: GraphNode, changes: Change[]): GraphNode => (changes.length ? { ...node, code: changed(node.code, changes) } : node);

const isPartName = (name: string): boolean => /^[A-Z]/.test(name);
/** `gitHub`, `arrow-right` as the end of a component's name: `GitHub`, `ArrowRight` */
const capital = (member: string): string => member.replace(/(?:^|[^\w$])(\w)/g, (_, first: string) => first.toUpperCase());

/** Whether an object has a component for each name, whatever the names look like: `const Icons = { logo: Command, gitHub: (props) => <svg … /> }`. */
const holdsComponents = (object: t.ObjectExpression): boolean =>
  object.properties.every((p) => {
    if (!t.isObjectProperty(p) || p.computed) return false;
    if (t.isIdentifier(p.value)) return isPartName(p.value.name);
    const fn = functionIn(p.value);
    return !!fn && isDrawn(fn) && fn.params.length < 2 && (!fn.params[0] || t.isObjectPattern(fn.params[0]) || /^(?:props|_)$/.test(t.isIdentifier(fn.params[0]) ? fn.params[0].name : ''));
  });

/** The function an expression is, or that `memo` and `forwardRef` are given. */
function functionIn(node: t.Node | null | undefined): t.FunctionExpression | t.ArrowFunctionExpression | null {
  if (t.isArrowFunctionExpression(node) || t.isFunctionExpression(node)) return node;
  const isWrapper = t.isCallExpression(node) && /^(?:memo|forwardRef)$/.test(t.isIdentifier(node.callee) ? node.callee.name : t.isMemberExpression(node.callee) && t.isIdentifier(node.callee.property) ? node.callee.property.name : '');
  return isWrapper ? functionIn(node.arguments[0]) : null;
}

function apart(code: string, file: string): Change[] {
  if (!/^\s*[A-Z]\w*\.[A-Z]\w*\s*=[^=]|\b[A-Z]\w*\s*(?::[^=;]+)?=\s*(?:Object\.assign\(|\{)/m.test(code)) return [];
  const changes: Change[] = [];
  const { program } = parseSource(code, file);
  const names = importedNames(code, program);
  const top = new Set(program.body.flatMap((s) => (t.isImportDeclaration(s) ? s.specifiers.map((one) => one.local.name) : Object.keys(t.getOuterBindingIdentifiers(s)))));
  const textOf = (node: t.Node): string => code.slice(node.start ?? 0, node.end ?? 0);
  /** The part as a statement before the one it stands in, and its name in its place. */
  const lift = (statement: t.Statement, owner: string, member: string, value: t.Node): void => {
    const fn = functionIn(value);
    if (!fn || !isDrawn(fn)) return;
    const own = t.isFunctionExpression(fn) && fn.id && !top.has(fn.id.name) ? fn.id.name : null;
    const name = own ?? names.fresh(member.startsWith(owner) ? member : `${owner}${capital(member)}`);
    top.add(name);
    const start = statement.start ?? 0;
    changes.push({ start, end: start, text: `const ${name} = ${textOf(value)}; ` }, { start: value.start ?? 0, end: value.end ?? 0, text: name });
  };
  for (const s of program.body) {
    if (t.isExpressionStatement(s) && t.isAssignmentExpression(s.expression, { operator: '=' })) {
      const { left, right } = s.expression;
      if (t.isMemberExpression(left) && !left.computed && t.isIdentifier(left.object) && t.isIdentifier(left.property) && isPartName(left.property.name) && top.has(left.object.name)) lift(s, left.object.name, left.property.name, right);
      continue;
    }
    const declared = t.isExportNamedDeclaration(s) ? s.declaration : s;
    const [only] = t.isVariableDeclaration(declared) && declared.declarations.length === 1 ? declared.declarations : [];
    if (!only || !t.isIdentifier(only.id) || !isPartName(only.id.name)) continue;
    const { init } = only;
    const isAssign = t.isCallExpression(init) && t.isMemberExpression(init.callee) && t.isIdentifier(init.callee.object, { name: 'Object' }) && t.isIdentifier(init.callee.property, { name: 'assign' });
    if (isAssign && init.arguments[0]) lift(s, only.id.name, 'Root', init.arguments[0]);
    const parts = isAssign ? init.arguments[1] : t.isTSAsExpression(init) || t.isTSSatisfiesExpression(init) ? init.expression : init;
    if (!t.isObjectExpression(parts)) continue;
    const all = holdsComponents(parts);
    for (const p of parts.properties) if (t.isObjectProperty(p) && !p.computed && (t.isIdentifier(p.key) || t.isStringLiteral(p.key)) && (all || isPartName(nameOf(p.key)))) lift(s, only.id.name, nameOf(p.key), p.value);
  }
  return changes;
}

/**
 * Components that are asked for through what holds them, by their own names: a file of the output has one component, so
 * there is no object of several to hold them.
 *
 *     const Card = { Root, Header }  … <Card.Root>           import { Root as CardRoot } … <CardRoot>
 *     import * as Card from './card' … <Card.Root>           import { Root as CardRoot } from './card' … <CardRoot>
 */
function byNameOut(nodes: readonly GraphNode[], project: Project): GraphNode[] {
  const sources = nodes.filter((node) => isSource(node) && /<[A-Z]\w*\.\w|=\s*\{|\bexport\b/.test(node.code));
  if (!nodes.some((node) => isSource(node) && /<[A-Z]\w*\.\w/.test(node.code))) return [...nodes];
  const asts = new Map(sources.map((node) => [node.file, parseSource(node.code, node.file)]));
  const programOf = (file: string): t.Program | null => asts.get(file)?.program ?? null;
  /** objects of components by file and name: the part each member is */
  const objects = new Map<string, Map<string, Part>>();
  for (const [file, { program }] of asts) for (const [name, parts] of objectsOf(program, (source) => !!resolveLocal(file, source, project))) objects.set(`${file} ${name}`, parts);
  /** what stands in the way of taking an object away: it is read as a value */
  const uses = sources.map((node) => ({ node, found: usesIn(node.file, asts.get(node.file)!, objects, programOf, project) }));
  for (const { found } of uses) for (const key of found.asValue) objects.delete(key);
  const exportsOf = (file: string): Set<string> => exportedNames(programOf(file)!);
  const asked = new Map<string, Set<string>>();
  for (const key of objects.keys()) {
    const at = key.lastIndexOf(' ');
    asked.set(key.slice(0, at), new Set([...(asked.get(key.slice(0, at)) ?? []), ...[...objects.get(key)!.values()].flatMap((part) => (part.from === null ? [part.name] : []))]));
  }
  return nodes.map((node) => {
    const use = uses.find((one) => one.node === node);
    if (!use) return node;
    const { program } = asts.get(node.file)!;
    const changes: Change[] = [];
    const names = importedNames(node.code, program);
    for (const { tag, holder, member, of } of use.found.tags) {
      const part = of.kind === 'object' ? objects.get(of.key)?.get(member) : { name: member, from: null };
      if (!part) continue;
      const source = part.from ?? of.source;
      const text = source === null ? part.name : names.of(part.name, source, false, source, part.name.startsWith(holder) ? part.name : `${holder}${capital(member)}`);
      changes.push({ start: tag.start ?? 0, end: tag.end ?? 0, text });
    }
    for (const s of program.body) {
      const own = (name: string): Map<string, Part> | undefined => objects.get(`${node.file} ${name}`);
      const declared = t.isExportNamedDeclaration(s) ? s.declaration : s;
      const [only] = t.isVariableDeclaration(declared) && declared.declarations.length === 1 ? declared.declarations : [];
      const named = only ? only.id : t.isExportDefaultDeclaration(s) ? s.declaration : null;
      if (t.isIdentifier(named) && own(named.name)) changes.push({ start: s.start ?? 0, end: s.end ?? 0, text: '' });
      if (t.isImportDeclaration(s) || (t.isExportNamedDeclaration(s) && s.specifiers.length)) {
        const texts = s.specifiers.map((one) => {
          const text = node.code.slice(one.start ?? 0, one.end ?? 0);
          const parts = use.found.specifiers.has(one) ? objects.get(use.found.specifiers.get(one)!) : undefined;
          if (!parts) return use.found.spaces.has(one) ? '' : text;
          return t.isExportSpecifier(one) ? [...parts].flatMap(([member, { name, from }]) => (from !== null ? [] : name.startsWith(nameOf(one.exported)) ? [name] : [`${name} as ${nameOf(one.exported)}${capital(member)}`])).join(', ') : '';
        });
        if (texts.every((text, i) => text === node.code.slice(s.specifiers[i]!.start ?? 0, s.specifiers[i]!.end ?? 0))) continue;
        changes.push({ start: s.start ?? 0, end: s.end ?? 0, text: written(s, texts) });
      }
    }
    const isOut = exportsOf(node.file);
    const missing = [...(asked.get(node.file) ?? [])].filter((part) => !isOut.has(part));
    if (missing.length) changes.push({ start: node.code.length, end: node.code.length, text: ` export { ${missing.join(', ')} };` });
    return withChanges(node, changes.length ? [...changes, names.change()] : []);
  });
}

/** An import or an export with other names in it. */
function written(s: t.ImportDeclaration | t.ExportNamedDeclaration, texts: readonly string[]): string {
  const isDefault = (i: number): boolean => t.isImportDefaultSpecifier(s.specifiers[i]);
  const isWhole = (i: number): boolean => t.isImportNamespaceSpecifier(s.specifiers[i]);
  const alone = texts.filter((text, i) => text && (isDefault(i) || isWhole(i)));
  const named = texts.filter((text, i) => text && !isDefault(i) && !isWhole(i));
  if (!alone.length && !named.length) return '';
  const type = (t.isImportDeclaration(s) ? s.importKind : s.exportKind) === 'type' ? ' type' : '';
  return `${t.isImportDeclaration(s) ? 'import' : 'export'}${type} ${[...alone, ...(named.length ? [`{ ${named.join(', ')} }`] : [])].join(', ')}${s.source ? ` from '${s.source.value}'` : ''};`;
}


function exportedNames(program: t.Program): Set<string> {
  return new Set(program.body.flatMap((s) => (!t.isExportNamedDeclaration(s) ? [] : s.declaration ? Object.keys(t.getBindingIdentifiers(s.declaration, false, true)) : s.specifiers.map((one) => nameOf(one.exported as t.Identifier)))));
}

/** A component that an object holds: by its name in the file of the object, or by the name a package has for it. */
interface Part {
  name: string;
  from: string | null;
}

/** The objects at the top of a file that hold components and nothing else: its own, those of other files of the project, and those of packages. */
function objectsOf(program: t.Program, isOwn: (source: string) => boolean): Map<string, Map<string, Part>> {
  const components = new Map<string, Part>(
    program.body.flatMap((s): [string, Part][] => {
      const here = (name: string): [string, Part] => [name, { name, from: null }];
      if (t.isImportDeclaration(s))
        return s.specifiers.flatMap((one): [string, Part][] => {
          if (t.isImportNamespaceSpecifier(one)) return [];
          if (isOwn(s.source.value)) return [here(one.local.name)];
          return t.isImportSpecifier(one) && s.importKind !== 'type' && one.importKind !== 'type' ? [[one.local.name, { name: nameOf(one.imported), from: s.source.value }]] : [];
        });
      const declared = t.isExportNamedDeclaration(s) ? s.declaration : s;
      if (t.isFunctionDeclaration(declared)) return declared.id && isDrawn(declared) ? [here(declared.id.name)] : [];
      return t.isVariableDeclaration(declared) ? declared.declarations.flatMap(({ id, init }) => (t.isIdentifier(id) && isDrawn(functionIn(init) ?? t.nullLiteral()) ? [here(id.name)] : [])) : [];
    }),
  );
  const out = new Map<string, Map<string, Part>>();
  for (const s of program.body) {
    const declared = t.isExportNamedDeclaration(s) ? s.declaration : s;
    for (const { id, init } of t.isVariableDeclaration(declared) && declared.declarations.length === 1 ? declared.declarations : []) {
      const object = t.isTSAsExpression(init) || t.isTSSatisfiesExpression(init) ? init.expression : init;
      if (!t.isIdentifier(id) || !isPartName(id.name) || !t.isObjectExpression(object) || !object.properties.length) continue;
      const parts = object.properties.map((p) => {
        const part = t.isObjectProperty(p) && t.isIdentifier(p.value) && isPartName(p.value.name) ? components.get(p.value.name) : undefined;
        return part && t.isObjectProperty(p) && !p.computed && (t.isIdentifier(p.key) || t.isStringLiteral(p.key)) ? ([nameOf(p.key), part] as const) : null;
      });
      if (parts.every((part) => part !== null)) out.set(id.name, new Map(parts));
    }
  }
  return out;
}

type Holder = { kind: 'object'; key: string; source: string | null } | { kind: 'file'; source: string };
interface Uses {
  tags: { tag: t.JSXMemberExpression; holder: string; member: string; of: Holder }[];
  /** objects by their keys, where something other than a tag asks for them */
  asValue: string[];
  /** the imports and exports that name an object */
  specifiers: Map<t.Node, string>;
  /** the imports of a whole file that only tags ask for */
  spaces: Set<t.Node>;
}

/** What a file does with objects of components, its own and those it imports, and with files it imports whole. */
function usesIn(file: string, ast: t.File, objects: ReadonlyMap<string, ReadonlyMap<string, Part>>, programOf: (file: string) => t.Program | null, project: Project): Uses {
  const out: Uses = { tags: [], asValue: [], specifiers: new Map(), spaces: new Set() };
  const holders = new Map<string, Holder & { by?: t.Node }>();
  for (const key of objects.keys()) if (key.startsWith(`${file} `)) holders.set(key.slice(file.length + 1), { kind: 'object', key, source: null });
  const objectAt = (from: string | null, name: string): string | null => {
    const at = from ? declaredIn(from, name, programOf, project) : null;
    return at && objects.has(`${at.file} ${at.name}`) ? `${at.file} ${at.name}` : null;
  };
  for (const s of ast.program.body) {
    if (t.isExportNamedDeclaration(s))
      for (const one of s.specifiers) {
        if (!t.isExportSpecifier(one)) continue;
        const key = s.source ? objectAt(resolveLocal(file, s.source.value, project), one.local.name) : (holders.get(one.local.name) as { key?: string } | undefined)?.key;
        if (key) out.specifiers.set(one, key);
      }
    if (!t.isImportDeclaration(s) || s.importKind === 'type') continue;
    const from = resolveLocal(file, s.source.value, project);
    if (!from) continue;
    for (const one of s.specifiers) {
      if (t.isImportNamespaceSpecifier(one)) {
        holders.set(one.local.name, { kind: 'file', source: s.source.value, by: one });
        continue;
      }
      const key = objectAt(from, t.isImportSpecifier(one) ? nameOf(one.imported) : 'default');
      if (!key) continue;
      out.specifiers.set(one, key);
      const declaring = key.slice(0, key.lastIndexOf(' '));
      holders.set(one.local.name, { kind: 'object', key, source: declaring === from ? s.source.value : pathBetween(file, declaring) });
    }
  }
  const asWhole = new Set<string>();
  traverse(ast, {
    JSXMemberExpression(path) {
      const { node: tag } = path;
      const of = t.isJSXIdentifier(tag.object) ? holders.get(tag.object.name) : undefined;
      if (!of || !t.isJSXIdentifier(tag.object) || path.scope.getBinding(tag.object.name)?.scope !== path.scope.getProgramParent()) return;
      const isKnown = of.kind === 'object' ? objects.get(of.key)!.has(tag.property.name) : isPartName(tag.property.name) && !!declaredIn(resolveLocal(file, of.source, project)!, tag.property.name, programOf, project);
      if (isKnown) out.tags.push({ tag, holder: tag.object.name, member: tag.property.name, of });
      else asWhole.add(tag.object.name);
    },
    Identifier(path) {
      const { node, parent } = path;
      if (!holders.has(node.name) || t.isImportSpecifier(parent) || t.isExportSpecifier(parent) || t.isExportDefaultDeclaration(parent) || t.isImportNamespaceSpecifier(parent) || t.isImportDefaultSpecifier(parent) || (t.isVariableDeclarator(parent) && parent.id === node)) return;
      if ((t.isMemberExpression(parent) && parent.property === node && !parent.computed) || (t.isObjectProperty(parent) && parent.key === node && !parent.shorthand)) return;
      asWhole.add(node.name);
    },
  });
  for (const [name, of] of holders) {
    if (of.kind === 'object') {
      if (asWhole.has(name)) out.asValue.push(of.key);
    } else if (of.by && !asWhole.has(name) && out.tags.some((one) => one.holder === name)) out.spaces.add(of.by);
  }
  return out;
}
