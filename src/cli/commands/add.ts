import { addFromRegistry, type AddResult } from '../../registry/add.js';
import { WEB_TARGETS } from '../../types.js';
import { oneOf } from '../args.js';
import { diagnosticLines } from '../format.js';
import { modelOf, type Command } from '../run.js';
import { counted } from '../words.js';

export const command: Command = async (run) => {
  const { values } = run;
  const target = oneOf('target', 'add', values.target, WEB_TARGETS);
  const result = await addFromRegistry(run.input, {
    ...(target ? { target } : {}),
    ...(values.out ? { out: values.out } : {}),
    ...(values.overwrite ? { overwrite: true } : {}),
    ...(values.bridge ? { bridge: true } : {}),
    ...(values['no-typecheck'] ? { typecheck: false } : {}),
    ...(values.ai ? { ai: modelOf(values) } : {}),
  });
  run.print(result, addLines(result));
  return result.status === 'unsupported' ? 2 : result.refused ? 1 : 0;
};

/** What was converted and written (control characters in the registry's text are already removed by the parser). */
function addLines(r: AddResult): string[] {
  const lines = [`${r.item} -> ${r.target}: ${r.status}${r.items.length > 1 ? ` (with ${r.items.slice(1).map((i) => i.name).join(', ')})` : ''}`];
  for (const e of r.entries) lines.push(`  ${e.file}: ${e.status}`, ...diagnosticLines(e.diagnostics.filter((d) => d.severity !== 'info')).map((line) => `    ${line}`));
  lines.push(...r.skipped.map((s) => `  not followed: ${s}`), ...r.notes.map((n) => `  note: ${n}`));
  if (r.refused) lines.push(`  ${r.refused}`);
  else lines.push(`  wrote ${counted(r.written.length, 'file')} under ${r.out}${r.unchanged.length ? ` (${r.unchanged.length} unchanged)` : ''}`, ...r.written.map((w) => `    ${w}`));
  lines.push(r.installCommand ? `  install (not run): ${r.installCommand}` : '  install: nothing new');
  if (r.docs) lines.push(`  the item says: ${r.docs}`);
  return lines;
}
