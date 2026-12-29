import * as t from '@babel/types';
import { pageAddress } from '../../../analyzer/pictures.js';
import { isCssModule, isSheet, plainName } from '../../../analyzer/sheets.js';
import { posix } from 'node:path';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EmittedFile } from '../../../types.js';
import type { GraphNode } from '../../../pipeline.js';
import { isAliased, packageName, resolveLocal } from '../../../analyzer/deps.js';
import { parseSource } from '../../../analyzer/parse.js';
import { importPath } from '../../shared/layout.js';
import { packageRange } from '../machine/index.js';
import type { NativeConversion } from '../plan.js';
import { nextFontData } from '../../../fonts/google.js';
import { familyOf } from '../fonts.js';
import { traverseText } from '../look/read/candidates.js';
import { compileSheet, compileTailwind, isTailwindSheet, usesTailwind } from '../look/tailwind.js';
import { closureOf, NEXT_ON_THE_WEB, sourcesIn, type WebComponent, type WebPartPlan } from './plan.js';

/** The folder of the output that holds the pages: the source of what runs in a web view, and its styles. */
export const WEB_FOLDER = 'morph-web';

const LOADS_TAILWIND = /@import\s+(?:url\()?["']tailwindcss|@tailwind\s+\w|@theme\b/;

/** The page is only as tall as what it shows, and what is behind the web view shows through. Expo makes #root a flex row. */
const PAGE = `html,
body {
  margin: 0;
  background: transparent;
  -webkit-text-size-adjust: 100%;
}

#root {
  display: block;
}
`;
const FULL = `html,
body,
#root {
  height: 100%;
}
`;

export interface WebOutput {
  files: EmittedFile[];
  /** the path of a helper (native-runtime/) from an output file; the helper is then part of the output */
  helperPath: (piece: string, from: string) => string;
}

/** Writes the parts: for each file a native one with the same exports, and its page. */
export async function writeWebParts(conversion: NativeConversion, nodes: readonly GraphNode[], plans: readonly WebPartPlan[], { files, helperPath }: WebOutput): Promise<void> {
  if (!plans.length) return;
  const pages = new Map(plans.flatMap(({ node }) => closureOf(nodes, node)).map((n) => [n.file, n]));
  const words = new Set<string>();
  for (const node of pages.values()) {
    const path = posix.join(WEB_FOLDER, plainName(node.rel));
    if (node.css) {
      if (LOADS_TAILWIND.test(node.code) && !isCssModule(node.rel)) continue;
      files.push({ path, contents: isTailwindSheet(node.code) ? await compileSheet(conversion, node.file, node.code) : node.code, kind: 'web' });
    } else if (node.addressOf) files.push({ path, contents: pageAddress(node.addressOf), kind: 'web' });
    else if (node.data && !node.picture) files.push({ path, contents: node.code, kind: 'web' });
    else if (node.picture) continue;
    else {
      const ast = parseSource(node.code, node.file);
      traverseText(ast, (word) => void words.add(word));
      files.push({ path, contents: sourceForThePage(conversion, node, ast, helperPath), kind: 'web' });
    }
  }
  const css = usesTailwind(conversion) === 'no' ? '' : (await compileTailwind(conversion, [...words])).css;
  files.push({ path: posix.join(WEB_FOLDER, 'page.css'), contents: `${css}${css ? '\n' : ''}${PAGE}`, kind: 'web' });
  if (plans.some(({ parts }) => parts.some((c) => c.size !== 'content'))) files.push({ path: posix.join(WEB_FOLDER, 'full.css'), contents: FULL, kind: 'web' });
  for (const plan of plans) files.push(...partFiles(plan, helperPath));
  // what Expo needs for a page: the rest comes with it
  for (const name of ['expo', 'react-dom', 'react-native-web', '@expo/metro-runtime']) conversion.packages.set(name, packageRange(name));
}

/** The source as the author wrote it. The folders are the same, so only what an alias or Next.js stood for is written anew. */
function sourceForThePage(conversion: NativeConversion, node: GraphNode, ast: t.File, helperPath: WebOutput['helperPath']): string {
  const { project, packages } = conversion;
  const path = posix.join(WEB_FOLDER, node.rel);
  const edits: { start: number; end: number; text: string }[] = [];
  const put = (at: t.Node, text: string): void => void edits.push({ start: at.start ?? 0, end: at.end ?? 0, text });
  for (const { value, node: literal, statement, type } of sourcesIn(ast)) {
    const local = resolveLocal(node.file, value, project);
    if (local) {
      const to = posix.join(WEB_FOLDER, posix.relative(project.root.replaceAll('\\', '/'), local.replaceAll('\\', '/')));
      if (isSheet(local) && t.isImportDeclaration(statement) && !statement.specifiers.length && LOADS_TAILWIND.test(project.rewritten?.get(local) ?? readFileSync(local, 'utf8'))) put(statement, '');
      else if (isAliased(value, project) || plainName(local) !== local) put(literal, `'${isSheet(local) || local.endsWith('.json') ? dotted(posix.relative(posix.dirname(path), plainName(to))) : importPath(path, to)}'`);
      continue;
    }
    if (value === 'next/font/google' && t.isImportDeclaration(statement)) {
      const loaders = statement.specifiers.flatMap((s) => (!type && t.isImportSpecifier(s) && s.importKind !== 'type' ? [{ local: s.local.name, family: familyOf(t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) }] : []));
      put(statement, loaders.length ? `import { googleFont } from '${helperPath('web-font', path)}';\n${loaders.map(({ local: name, family }) => `const ${name} = googleFont('${family}'${rangeOfWeights(project.root, family)});`).join('\n')}` : '');
      continue;
    }
    const next = NEXT_ON_THE_WEB[value];
    if (next && t.isImportDeclaration(statement)) {
      const names = statement.specifiers.map((s) => (t.isImportDefaultSpecifier(s) ? (s.local.name === next ? next : `${next} as ${s.local.name}`) : `type ${t.isImportSpecifier(s) && t.isIdentifier(s.imported) && s.imported.name !== s.local.name ? `${s.imported.name} as ` : ''}${s.local.name}`));
      put(statement, `import { ${names.join(', ')} } from '${helperPath('web-next', path)}';`);
      continue;
    }
    if (!type) packages.set(packageName(value), rangeIn(project.root, packageName(value)));
  }
  let code = node.code;
  for (const { start, end, text } of edits.sort((a, b) => b.start - a.start)) code = code.slice(0, start) + text + code.slice(end);
  return code;
}

/** The weights a variable font has, from the font list of the project's Next.js: Google refuses a range that is not the font's. */
function rangeOfWeights(root: string, family: string): string {
  const data = nextFontData(root);
  const axis = typeof data === 'string' ? undefined : data.families[family]?.axes?.find((a) => a.tag === 'wght');
  return axis ? `, '${axis.min}..${axis.max}'` : '';
}

const dotted = (path: string): string => (path.startsWith('.') ? path : `./${path}`);

/** The version the web project has of a package, which is the one its page was made with. */
function rangeIn(root: string, name: string): string {
  // one copy of React runs on both sides
  if (name === 'react' || name === 'react-dom') return packageRange(name);
  try {
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Partial<Record<string, Record<string, string>>>;
    for (const kind of ['dependencies', 'devDependencies', 'peerDependencies']) {
      const range = manifest[kind]?.[name];
      if (range && !/^(?:workspace|file|link|catalog):/.test(range)) return range;
    }
  } catch {
    // a component without a project around it
  }
  return packageRange(name);
}

function partFiles({ node, reason, parts }: WebPartPlan, helperPath: WebOutput['helperPath']): EmittedFile[] {
  const base = node.rel.replace(/\.(tsx|ts|jsx|js|mts|mjs)$/, '');
  const out = `${base}.tsx`;
  const source = posix.join(WEB_FOLDER, node.rel);
  const imports: string[] = [];
  const exports: string[] = [];
  const pages: EmittedFile[] = [];
  for (const c of parts) {
    const { name, exportName } = c;
    const isDefault = exportName === 'default';
    const page = posix.join(WEB_FOLDER, `${base}${parts.length > 1 ? `.${name}` : ''}.page.tsx`);
    const own = isDefault ? name : `{ ${name} }`;
    pages.push({
      path: page,
      kind: 'web',
      contents: `'use dom';

import type { ComponentProps } from 'react';
import '${dotted(posix.relative(posix.dirname(page), posix.join(WEB_FOLDER, 'page.css')))}';
${c.size === 'content' ? '' : `import '${dotted(posix.relative(posix.dirname(page), posix.join(WEB_FOLDER, 'full.css')))}';\n`}import { useGiven } from '${helperPath('web-page', page)}';
import type { PageProps } from '${helperPath('web-part', page)}';
import ${own} from '${importPath(page, source)}';

export default function ${name}Page(page: PageProps) {
  const given = useGiven<ComponentProps<typeof ${name}>>(page);
  return <${name} {...given} />;
}
`,
    });
    imports.push(`import ${name}Page from '${importPath(out, page)}';`, `import type ${isDefault ? `${name}OnTheWeb` : `{ ${name} as ${name}OnTheWeb }`} from '${importPath(out, source)}';`);
    exports.push(component(c));
  }
  const contents = `// Runs in a web view: ${reason.replace(/\s+/g, ' ')}
import type { ComponentProps } from 'react';
import type { DOMProps } from 'expo/dom';
import { WebPart } from '${helperPath('web-part', out)}';
${imports.join('\n')}
${typeExports(node, importPath(out, source))}
${exports.join('\n\n')}
`;
  return [{ path: out, contents, kind: 'component' }, ...pages];
}

/** The native component: the same name, the same props but those that cannot reach a page. */
function component({ name, exportName, alsoNamed, props, size, noProps }: WebComponent): string {
  const text = props.filter((p) => p.own && p.plan === 'text' && !p.result);
  const out = [...props.filter((p) => (p.own || p.name === 'ref') && (p.plan === 'drop' || p.result)), ...text];
  const all = `ComponentProps<typeof ${name}OnTheWeb>`;
  const kept = out.length ? `Omit<${all}, ${out.map((p) => `'${p.name}'`).join(' | ')}>` : all;
  const asText = text.length ? ` & { ${text.map((p) => `${p.name}${p.optional ? '?' : ''}: string | number | null`).join('; ')} }` : '';
  const type = `${noProps ? '' : `${kept}${asText} & `}{ dom?: DOMProps }`;
  return `export ${exportName === 'default' && !alsoNamed ? 'default ' : ''}function ${name}({ dom, ...given }: ${type}) {
  return <WebPart page={${name}Page} given={given}${size === 'content' ? '' : ` size="${size}"`} dom={dom} />;
}${alsoNamed ? `

export default ${name};` : ''}`;
}

/** The types the file exported, from where they still are. */
function typeExports(node: GraphNode, from: string): string {
  const names = parseSource(node.code, node.file).program.body.flatMap((s): string[] => {
    if (!t.isExportNamedDeclaration(s)) return [];
    if (t.isTSInterfaceDeclaration(s.declaration) || t.isTSTypeAliasDeclaration(s.declaration)) return [s.declaration.id.name];
    return s.specifiers.flatMap((one) => (t.isExportSpecifier(one) && (s.exportKind === 'type' || one.exportKind === 'type') && t.isIdentifier(one.exported) ? [one.exported.name] : []));
  });
  return names.length ? `\nexport type { ${names.join(', ')} } from '${from}';\n` : '';
}
