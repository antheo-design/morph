import * as t from '@babel/types';
import type { ModuleIR } from '../../ir/model.js';
import { MOTION_PACKAGES } from '../../analyzer/deps.js';
import { templateExpressions } from '../shared/inline.js';
import type { WebContext } from '../shared/module.js';

/**
 * Framer's useMotionTemplate is a tag (`useMotionTemplate\`blur(${x}px)\``). Kept in a name of its own
 * (`const bg = useMotionTemplate\`…\``, or the IR's `useMotionTemplate` hook item) the Angular emitter writes it as
 * motion's `transformValue` member (emit.ts, declareMotionTemplate). Written anywhere else (in the markup, inside a
 * style object, in a handler, under another local name), nothing converts it and the tag would be printed as it is, a
 * name the output never declares: a located `motion-hook` error, once per file, at the first such tag.
 */
export function reportInlineMotionTemplates(mod: ModuleIR, ctx: WebContext): void {
  const tags = new Set<string>();
  for (const decl of mod.imports) {
    if (!MOTION_PACKAGES.has(decl.source.value)) continue;
    for (const s of decl.specifiers) if (t.isImportSpecifier(s) && (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) === 'useMotionTemplate') tags.add(s.local.name);
  }
  if (!tags.size) return;
  const roots: t.Node[] = [];
  for (const comp of mod.components) {
    templateExpressions(comp.template, roots);
    for (const f of comp.fragments) templateExpressions(f.template, roots);
  }
  for (const fn of [...mod.components, ...mod.hooks]) {
    for (const item of fn.items) {
      // the forms the emitter converts: only their interpolations are searched
      if (item.kind === 'hook' && item.hook === 'useMotionTemplate' && item.id && t.isIdentifier(item.id)) {
        for (const a of item.call.arguments) roots.push(a);
        continue;
      }
      if (item.kind === 'derived' && t.isIdentifier(item.id) && t.isTaggedTemplateExpression(item.init) && t.isIdentifier(item.init.tag, { name: 'useMotionTemplate' })) {
        roots.push(item.init.quasi);
        continue;
      }
      for (const v of Object.values(item)) if (t.isNode(v)) roots.push(v);
    }
  }
  for (const root of roots) {
    let found: t.TaggedTemplateExpression | null = null;
    t.traverseFast(root, (n) => {
      if (!found && t.isTaggedTemplateExpression(n) && t.isIdentifier(n.tag) && tags.has(n.tag.name)) found = n;
    });
    if (!found) continue;
    const at: t.TaggedTemplateExpression = found;
    const line = at.loc?.start.line;
    ctx.diagnostics.push({
      code: 'motion-hook',
      severity: 'error',
      message:
        'useMotionTemplate is written inline (in the markup or an expression), not kept in a name: Angular writes it as one motion value made at setup (`transformValue(() => `…${x.get()}…`)`), a class member that needs a name of its own (`const bg = useMotionTemplate`…``). Not converted.',
      file: ctx.sourceRel,
      target: ctx.target,
      ...(line ? { line } : {}),
    });
    return;
  }
}
