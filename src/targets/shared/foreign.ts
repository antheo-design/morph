import * as t from '@babel/types';
import type { Diagnostic, WebTarget } from '../../types.js';
import type { ModuleIR, TNode } from '../../ir/model.js';
import { classifyImport, resolveLocal, type Project } from '../../analyzer/deps.js';

const TARGET_NAME: Record<WebTarget, string> = { vue: 'Vue', svelte: 'Svelte', angular: 'Angular' };

/**
 * A component tag whose binding a package gives (`<Swiper>`, `<Player>`), when morph maps nothing of that package:
 * the package is React-only or unknown, and its component cannot render in a target template even when the package's
 * other exports (functions, classes) run anywhere. Mapped packages (motion, icons, next) and local files are never
 * reported here; a package already classified as a React library is reported where it is imported.
 */
export function reportForeignComponents(mod: ModuleIR, project: Project, target: WebTarget): Diagnostic[] {
  const fromPackage = new Map<string, { source: string; line: number | undefined }>();
  for (const decl of mod.imports) {
    if (decl.importKind === 'type' || resolveLocal(mod.file, decl.source.value, project)) continue;
    const kind = classifyImport(decl.source.value);
    if (kind !== 'agnostic' && kind !== 'unknown') continue;
    for (const s of decl.specifiers) {
      if (t.isImportSpecifier(s) && s.importKind === 'type') continue;
      fromPackage.set(s.local.name, { source: decl.source.value, line: decl.loc?.start.line });
    }
  }
  if (!fromPackage.size) return [];
  const out: Diagnostic[] = [];
  const seen = new Set<string>();
  const visit = (n: TNode): void => {
    switch (n.type) {
      case 'element': {
        const root = n.tag.split('.')[0] ?? n.tag;
        const from = n.component ? fromPackage.get(root) : undefined;
        if (from && !seen.has(n.tag)) {
          seen.add(n.tag);
          out.push({
            code: 'react-library',
            severity: 'error',
            message: `<${n.tag}> is a component from ${from.source}, a package morph does not convert: a React component has no automatic ${TARGET_NAME[target]} counterpart.`,
            file: mod.file,
            ...(from.line ? { line: from.line } : {}),
          });
        }
        for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(visit);
        n.children.forEach(visit);
        return;
      }
      case 'if':
        for (const b of n.branches) b.children.forEach(visit);
        return;
      case 'slot':
        n.fallback.forEach(visit);
        return;
      case 'for':
      case 'fragment':
      case 'keyed':
      case 'presence':
        n.children.forEach(visit);
        return;
      default:
        return;
    }
  };
  for (const c of mod.components) {
    visit(c.template);
    for (const f of c.fragments) visit(f.template);
  }
  return out;
}
