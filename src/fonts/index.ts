import * as t from '@babel/types';
import type { Diagnostic } from '../types.js';
import type { Project } from '../analyzer/deps.js';
import { localFontRequest, type Carried } from './local.js';
import { carryFont } from './carry.js';
import { googleCarried, googleKey } from './google.js';

export { carriedFontFiles } from './carry.js';
export { prepareGoogleFonts } from './google.js';

/** What a module statement needs to carry its next/font calls. */
export interface FontContext {
  diagnostics: Diagnostic[];
  sourceFile: string;
  projectRoot: string;
  /** output path of the file the statement is written to */
  outPath: string;
  /** names the module already binds (the imported font object takes a free one) */
  taken: Set<string>;
  /** the conversion's project: under the fonts option, the Google fonts prepared for it (google.ts) */
  project?: Project;
}

/**
 * Carries the next/font/local calls of one module statement whose font files the conversion can reach: each call becomes
 * the font object of a generated module (see carry.ts), imported before the statement. A call that cannot be carried is
 * left as it is, with the reason, for the next-font warning to say. A next/font/google call is carried only when the
 * conversion ran with the fonts option (google.ts downloaded its files first); without it, it is left exactly as before.
 */
export function carryNextFonts(stmt: t.Statement, nextFonts: Map<string, string>, ctx: FontContext): { imports: t.ImportDeclaration[]; refused: Map<t.Node, string> } {
  const imports: t.ImportDeclaration[] = [];
  const refused = new Map<t.Node, string>();
  const decl = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
  if (!t.isVariableDeclaration(decl)) return { imports, refused };
  for (const d of decl.declarations) {
    const call = d.init;
    if (!t.isCallExpression(call) || !t.isIdentifier(call.callee) || !nextFonts.has(call.callee.name) || !t.isIdentifier(d.id)) continue;
    // next/font/local is the default import ('' imported name); a Google family is named
    const loader = nextFonts.get(call.callee.name) ?? '';
    let carried: Carried;
    if (loader !== '') {
      // a Google family: only what the fonts option prepared for this conversion; without it, nothing changes
      const google = ctx.project ? googleCarried(ctx.project, googleKey(loader, call.arguments[0])) : undefined;
      if (!google) continue;
      carried = google;
    } else carried = decl.kind !== 'const' ? { refused: 'Next.js takes a font loader call only as a module-level const' } : localFontRequest(call, ctx.sourceFile, ctx.projectRoot);
    if ('refused' in carried) {
      refused.set(call, carried.refused);
      continue;
    }
    let name = `${d.id.name}Loaded`;
    for (let i = 2; ctx.taken.has(name); i++) name = `${d.id.name}Loaded${i}`;
    ctx.taken.add(name);
    const { importDecl, value } = carryFont(ctx.diagnostics, carried.request, d.id.name, ctx.outPath, name);
    imports.push(importDecl);
    d.init = t.identifier(value.name);
  }
  return { imports, refused };
}
