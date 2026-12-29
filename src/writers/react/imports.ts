import type { FormImport } from '../../form/types.js';

/** The file's imports as statements: one for each package, React's first unless the source had it elsewhere. */
export function importLines(own: readonly FormImport[], added: readonly FormImport[]): string[] {
  const groups = new Map<string, FormImport[]>();
  const all = [...own, ...added];
  if (!own.some((i) => i.from === 'react') && added.some((i) => i.from === 'react')) groups.set('react', []);
  for (const i of all) {
    const group = groups.get(i.from) ?? [];
    groups.set(i.from, group);
    const known = group.find((g) => g.imported === i.imported && g.local === i.local);
    // one import gives both the value and the type of a name
    if (known) known.typeOnly &&= i.typeOnly;
    else group.push({ ...i });
  }
  return [...groups].flatMap(([from, group]) => statements(from, group));
}

function statements(from: string, group: readonly FormImport[]): string[] {
  const out: string[] = [];
  const source = `'${from}';`;
  if (group.some((i) => i.imported === '')) out.push(`import ${source}`);
  for (const i of group) if (i.imported === '*') out.push(`import ${i.typeOnly ? 'type ' : ''}* as ${i.local} from ${source}`);
  const listed = group.filter((i) => !['', '*', 'default'].includes(i.imported));
  const named = [...listed.filter((i) => !i.typeOnly), ...listed.filter((i) => i.typeOnly)];
  const defaults = group.filter((i) => i.imported === 'default');
  const onlyTypes = named.length > 0 && named.every((i) => i.typeOnly);
  // `import Card, { type Props }` is one statement, but a default that is a type has to stand alone
  const joined = defaults.length === 1 && !defaults[0]!.typeOnly && named.length > 0 && !onlyTypes ? defaults[0]! : null;
  for (const d of defaults) if (d !== joined) out.push(`import ${d.typeOnly ? 'type ' : ''}${d.local} from ${source}`);
  if (named.length) {
    const names = named.map((i) => `${i.typeOnly && !onlyTypes ? 'type ' : ''}${i.imported === i.local ? i.local : `${/^[\w$]+$/.test(i.imported) ? i.imported : JSON.stringify(i.imported)} as ${i.local}`}`);
    out.push(`import ${onlyTypes ? 'type ' : ''}${joined ? `${joined.local}, ` : ''}{ ${names.join(', ')} } from ${source}`);
  }
  return out;
}
