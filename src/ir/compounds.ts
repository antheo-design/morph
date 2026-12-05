import * as t from '@babel/types';
import type { ModuleIR, TNode } from './model.js';
import { unwrap } from './lower.js';

/**
 * Compound components: a root component that carries its parts as members, so callers write `<Card.Header>`. React
 * builds them two ways, `const Card = Object.assign(CardRoot, { Header, Body })` and `Card.Header = Header`. A target
 * component is a file, not an object to hang members on, so each target gets one form: the root and every part are
 * components of their own (a file each in Vue and Svelte, a class each in Angular), `Card` is another name for the
 * root, and `<Card.Header>` is the part itself, in the same file and in every file that imports `Card`.
 */

/** `Object.assign(…)` */
function isObjectAssign(call: t.CallExpression): boolean {
  return t.isMemberExpression(call.callee) && !call.callee.computed && t.isIdentifier(call.callee.object, { name: 'Object' }) && t.isIdentifier(call.callee.property, { name: 'assign' });
}

/**
 * Takes the compound declarations out of the module body into `module.compounds` (root → member → part) and
 * `module.aliases`; `componentNames` are the module's components. Parts of an exported root are exported too, so
 * other files reach them.
 */
export function collectCompounds(module: ModuleIR, componentNames: ReadonlySet<string>): void {
  const compounds = new Map<string, Map<string, string>>();
  const rootOf = (name: string): string | null => (componentNames.has(name) ? name : (module.aliases.get(name) ?? null));
  const add = (root: string, member: string, part: string): void => {
    let parts = compounds.get(root);
    if (!parts) compounds.set(root, (parts = new Map()));
    parts.set(member, part);
  };
  module.moduleBody = module.moduleBody.filter((stmt) => {
    const decl = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
    // const Card = Object.assign(CardRoot, { Header, Body: CardBody })
    const d = t.isVariableDeclaration(decl) && decl.kind === 'const' && decl.declarations.length === 1 ? decl.declarations[0] : undefined;
    const init = d?.init ? unwrap(d.init) : null;
    if (d && t.isIdentifier(d.id) && t.isCallExpression(init) && isObjectAssign(init) && init.arguments.length === 2) {
      const [first, second] = init.arguments;
      const root = t.isIdentifier(first) ? rootOf(first.name) : null;
      const members = t.isObjectExpression(second)
        ? second.properties.map((p) => {
            if (!t.isObjectProperty(p) || p.computed || !t.isIdentifier(p.value)) return null;
            const key = t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null;
            const part = rootOf(p.value.name);
            return key && part ? { key, part } : null;
          })
        : [];
      if (root && members.length && members.every((m) => m !== null)) {
        for (const m of members) if (m) add(root, m.key, m.part);
        module.aliases.set(d.id.name, root);
        return false;
      }
    }
    // Card.Header = Header
    if (t.isExpressionStatement(stmt) && t.isAssignmentExpression(stmt.expression, { operator: '=' })) {
      const { left, right } = stmt.expression;
      if (t.isMemberExpression(left) && !left.computed && t.isIdentifier(left.object) && t.isIdentifier(left.property) && t.isIdentifier(right)) {
        const root = rootOf(left.object.name);
        const part = rootOf(right.name);
        if (root && part) {
          add(root, left.property.name, part);
          return false;
        }
      }
    }
    return true;
  });
  if (!compounds.size) return;
  module.compounds = compounds;
  const exported = (name: string): boolean => module.exportedNames.has(name) || module.defaultExport === name || [...module.aliases].some(([alias, real]) => real === name && (module.exportedNames.has(alias) || module.defaultExport === alias));
  for (const [root, parts] of compounds) if (exported(root)) for (const part of parts.values()) module.exportedNames.add(part);
}

/** The part a member tag names (`Card.Header`), through the module's compounds, or null. */
export function compoundPart(module: ModuleIR, owner: string, member: string): string | null {
  const root = module.components.some((c) => c.name === owner) ? owner : (module.aliases.get(owner) ?? owner);
  return module.compounds?.get(root)?.get(member) ?? null;
}

/** Whether a component is the root or a part of a compound: it stands alone (its own file), as its callers name it. */
export function inCompound(module: ModuleIR, name: string): boolean {
  for (const [root, parts] of module.compounds ?? []) if (root === name || [...parts.values()].includes(name)) return true;
  return false;
}

/** Every element of a component's markup (its template and its render helpers), for a tag rewrite. */
function eachElement(module: ModuleIR, visit: (n: Extract<TNode, { type: 'element' }>) => void): void {
  const walk = (n: TNode): void => {
    switch (n.type) {
      case 'element':
        visit(n);
        for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(walk);
        n.children.forEach(walk);
        return;
      case 'if':
        for (const b of n.branches) b.children.forEach(walk);
        return;
      case 'slot':
        n.fallback.forEach(walk);
        return;
      case 'for':
      case 'fragment':
      case 'keyed':
      case 'presence':
        n.children.forEach(walk);
        return;
      default:
        return;
    }
  };
  for (const c of module.components) {
    walk(c.template);
    for (const f of c.fragments) walk(f.template);
  }
}

/**
 * `<Card.Header>` where the module declares `Card`: the part's own tag. `<Card>` where `Card` is another name for a
 * component of the module (a compound's root, `memo(ChipView)`): that component's tag.
 */
export function resolveCompoundTags(module: ModuleIR): void {
  if (!module.compounds && !module.aliases.size) return;
  const names = new Set(module.components.map((c) => c.name));
  eachElement(module, (n) => {
    if (!n.component) return;
    const dot = n.tag.indexOf('.');
    if (dot < 0) {
      const real = module.aliases.get(n.tag);
      if (real && names.has(real)) n.tag = real;
      return;
    }
    if (n.tag.indexOf('.', dot + 1) >= 0) return;
    const part = compoundPart(module, n.tag.slice(0, dot), n.tag.slice(dot + 1));
    if (part) n.tag = part;
  });
}

/**
 * `<Card.Header>` where `Card` is imported from a module that declares it as a compound: the part is imported under a
 * name of its own (`import { Header as CardHeader } from './card'`), which each target resolves to the part's file.
 * `imported` gives the module that declares what a local import binds (through barrels), the name it declares it by,
 * and the specifier that reaches that module from this one.
 */
export function linkImportedCompounds(module: ModuleIR, imported: (local: string) => { mod: ModuleIR; name: string; source: string } | null): void {
  const taken = new Set([...module.moduleJsx.moduleNames, ...module.imports.flatMap((d) => d.specifiers.map((s) => s.local.name))]);
  const linked = new Map<string, string>();
  eachElement(module, (n) => {
    const dot = n.tag.indexOf('.');
    if (!n.component || dot < 0 || n.tag.indexOf('.', dot + 1) >= 0) return;
    const already = linked.get(n.tag);
    if (already) {
      n.tag = already;
      return;
    }
    const owner = n.tag.slice(0, dot);
    const member = n.tag.slice(dot + 1);
    const imp = imported(owner);
    if (!imp) return;
    const exportName = imp.name === 'default' ? imp.mod.defaultExport : imp.name;
    const part = exportName ? compoundPart(imp.mod, exportName, member) : null;
    if (!part) return;
    let local = `${owner}${member}`;
    for (let i = 2; taken.has(local); i++) local = `${owner}${member}${i}`;
    taken.add(local);
    // from the module that declares the part (a barrel in between exports the compound, not its parts)
    module.imports.push(t.importDeclaration([t.importSpecifier(t.identifier(local), t.identifier(part))], t.stringLiteral(imp.source)));
    linked.set(n.tag, local);
    n.tag = local;
  });
}
