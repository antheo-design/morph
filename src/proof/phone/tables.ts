import * as t from '@babel/types';
import { namesOf } from '../../form/scope.js';
import type { FormUnit } from '../../form/types.js';
import { walkUnit } from '../../form/walk.js';

/**
 * `const styles = { info: { box: 'bg-sky-50', icon: Info } }` holds looks and more in one table, and a phone's file keeps
 * its looks elsewhere. Once the looks are out of the view, what nothing reads any more says nothing, so it goes from the
 * table. Only from a table whose every use is seen to read members by their names; any other one stays whole.
 */
export function withoutUnread(unit: FormUnit): void {
  for (const s of unit.module) {
    const made = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (!t.isVariableDeclaration(made) || t.isExportNamedDeclaration(s)) continue;
    for (const d of made.declarations) {
      if (!t.isIdentifier(d.id) || !t.isObjectExpression(d.init)) continue;
      const rows = d.init.properties.map((p) => (t.isObjectProperty(p) && t.isObjectExpression(p.value) ? p.value : null));
      if (!rows.length || rows.some((r) => !r)) continue;
      const read = membersRead(unit, d.id.name, d);
      if (!read) continue;
      for (const row of rows) row!.properties = row!.properties.filter((p) => !t.isObjectProperty(p) || p.computed || !(t.isIdentifier(p.key) || t.isStringLiteral(p.key)) || read.has(t.isIdentifier(p.key) ? p.key.name : p.key.value));
    }
  }
}

/** The members that are read of the rows of a table, or null when a use of it does not say which. */
function membersRead(unit: FormUnit, table: string, declaration: t.Node): Set<string> | null {
  const read = new Set<string>();
  /** names that hold a row */
  const rows = new Set<string>();
  let sure = true;
  const isRow = (n: t.Node | null | undefined): boolean => (t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && t.isIdentifier(n.object, { name: table });
  /** the names that code still reads: a member that is taken out and never read is not read */
  const used = new Set<string>();
  walkUnit(unit, { name: (n, place) => void (place.role !== 'declare' && used.add(n.name)), node: (n) => void (n.kind === 'component' && used.add(n.name.split('.')[0]!)) });
  const taken = (pattern: t.Node | null | undefined): void => {
    if (t.isIdentifier(pattern)) rows.add(pattern.name);
    else if (t.isObjectPattern(pattern) && pattern.properties.every((p) => t.isObjectProperty(p) && !p.computed && t.isIdentifier(p.key))) {
      for (const p of pattern.properties as t.ObjectProperty[]) if (namesOf(p.value).some((n) => used.has(n))) read.add((p.key as t.Identifier).name);
    } else sure = false;
  };
  const seen = new Set<t.Node>();
  for (const own of [...unit.components, ...unit.hooks]) {
    for (const s of own.steps) {
      if ((s.kind === 'taken' || s.kind === 'derived') && isRow(s.value)) {
        taken(s.kind === 'taken' ? s.pattern : t.identifier(s.name));
        seen.add(s.value);
      }
    }
  }
  const member = (n: t.Node, parent: t.Node | null, key: string): boolean => {
    if ((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && key === 'object' && !parent.computed && t.isIdentifier(parent.property)) return !!read.add(parent.property.name);
    if (t.isVariableDeclarator(parent) && key === 'init') return taken(parent.id), true;
    return seen.has(n);
  };
  walkUnit(unit, {
    enter(n, place) {
      if (n === declaration) return false;
      if (isRow(n) && !member(n, place.parent, place.key)) sure = false;
      return undefined;
    },
    name(n, place) {
      if (n.name === table && !(t.isMemberExpression(place.parent) || t.isOptionalMemberExpression(place.parent) ? place.key === 'object' : false)) sure = false;
      else if (rows.has(n.name) && place.role === 'read' && !member(n, place.parent, place.key)) sure = false;
    },
  });
  return sure ? read : null;
}
