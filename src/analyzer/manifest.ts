import { relative } from 'node:path';
import * as t from '@babel/types';
import type { AnalyzeResult, ComponentInfo, Diagnostic, Features, ModuleImport } from '../types.js';
import { classifyImport, resolveLocal, type Project } from './deps.js';
import { lowerGraph, type GraphNode } from '../pipeline.js';
import { moduleDiagnostics } from '../ir/lower.js';
import { classesOut } from '../written/classes.js';
import type { ComponentIR } from '../ir/model.js';
import { toPosix } from '../utils/fs-safe.js';
import { isSheet } from './sheets.js';

const GLSL = /gl_FragColor|gl_FragCoord|\bvoid\s+main\s*\(|precision\s+(high|medium|low)p\b|\/\*\s*glsl\s*\*\//;

function componentInfo(c: ComponentIR): ComponentInfo {
  const hooks = new Set<string>();
  let usesCanvas = false;
  let usesWebGL = false;
  for (const item of c.items) {
    if (item.kind === 'hook') hooks.add(item.hook);
    if (item.kind === 'state') hooks.add('useState');
    if (item.kind === 'ref') hooks.add('useRef');
    if (item.kind === 'effect') {
      hooks.add(item.phase === 'effect' ? 'useEffect' : 'useLayoutEffect');
      t.traverseFast(item.body, (n) => {
        if (t.isCallExpression(n) && t.isMemberExpression(n.callee) && t.isIdentifier(n.callee.property, { name: 'getContext' })) {
          const arg = n.arguments[0];
          if (t.isStringLiteral(arg) && /webgl/.test(arg.value)) usesWebGL = true;
          else usesCanvas = true;
        }
      });
    }
    if (item.kind === 'id') hooks.add('useId');
  }
  let usesMotion = false;
  const walk = (n: unknown): void => {
    if (!n || typeof n !== 'object') return;
    if ('motion' in n && (n as { motion: unknown }).motion) usesMotion = true;
    if ('type' in n && (n as { type: string }).type === 'presence') usesMotion = true;
    for (const key of ['children', 'branches']) {
      const v = (n as Record<string, unknown>)[key];
      if (Array.isArray(v)) v.forEach(walk);
    }
  };
  walk(c.template);
  return {
    name: c.name,
    exported: c.exported,
    isDefault: c.isDefault,
    props: [...c.declared.entries()].map(([name, m]) => {
      const p = c.props.find((x) => x.key === name);
      return { name, optional: m.optional, hasDefault: !!p?.defaultValue, kind: p?.kind ?? (name === 'children' ? 'children' : 'value') };
    }),
    hooks: [...hooks],
    usesMotion,
    usesCanvas,
    usesWebGL,
  };
}

/** What a component file is made of: its components, hooks, imports, the web features it uses and every finding. */
export function buildAnalysis(entry: string, nodes: GraphNode[], project: Project, graphDiagnostics: Diagnostic[]): AnalyzeResult {
  // (a class component is looked at as the function it becomes, except by a phone, which keeps it)
  const classes: Diagnostic[] = [];
  const modules = lowerGraph(classesOut(nodes, project, classes)?.nodes ?? nodes, project);
  const mod = modules.get(entry);
  const features: Features = { tailwind: false, framerMotion: false, canvas2d: false, webgl: false, glsl: false, svg: false, cssImports: [], nextFont: false, customHooks: [], effects: 0 };
  const imports: ModuleImport[] = [];
  for (const node of nodes) {
    if (node.css) {
      features.cssImports.push(node.rel);
      continue;
    }
    if (/class(Name)?=["'{][^"'}]*\b(flex|grid|px-|py-|text-|bg-|rounded|shadow|w-|h-)/.test(node.code) || /cn\(/.test(node.code)) features.tailwind = true;
    if (/from ['"](framer-motion|motion\/react)/.test(node.code)) features.framerMotion = true;
    if (/getContext\(\s*['"]2d/.test(node.code)) features.canvas2d = true;
    if (/getContext\(\s*['"](webgl2?|experimental-webgl)/.test(node.code)) features.webgl = true;
    if (GLSL.test(node.code)) features.glsl = true;
    if (/<svg[\s>]/.test(node.code)) features.svg = true;
    if (/from ['"]next\/font/.test(node.code)) features.nextFont = true;
    const m = modules.get(node.file);
    if (m) {
      features.customHooks.push(...m.hooks.map((h) => h.name));
      for (const c of m.components) features.effects += c.items.filter((i) => i.kind === 'effect').length;
    }
  }
  if (mod) {
    for (const decl of mod.imports) {
      const source = decl.source.value;
      const resolved = resolveLocal(entry, source, project);
      const names = decl.specifiers.map((s) => s.local.name);
      const kind = resolved ? (isSheet(source) ? 'css' : 'local') : classifyImport(source);
      imports.push({ source, kind, names, ...(resolved ? { resolved: toPosix(relative(project.root, resolved)) } : {}) });
    }
  }
  const diagnostics: Diagnostic[] = [...graphDiagnostics, ...classes];
  for (const m of modules.values()) {
    for (const d of moduleDiagnostics(m)) diagnostics.push({ ...d, ...(d.file ? { file: toPosix(relative(project.root, d.file)) } : {}) });
  }
  const entryNode = nodes.find((n) => n.file === entry);
  return {
    file: entryNode?.rel ?? toPosix(relative(project.root, entry)),
    components: mod?.components.map(componentInfo) ?? [],
    hooks: mod?.hooks.map((h) => h.name) ?? [],
    imports,
    features,
    diagnostics,
    graph: [...(entryNode ? [entryNode.rel] : []), ...nodes.filter((n) => n.file !== entry).map((n) => n.rel)],
  };
}
