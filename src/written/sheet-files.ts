import { existsSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import type { Project } from '../analyzer/deps.js';
import { isPictureFile } from '../analyzer/pictures.js';
import { isSheet, plainSheet } from '../analyzer/sheets.js';
import type { GraphNode } from '../pipeline.js';
import { isInside, readSourceFile, toPosix } from '../utils/fs-safe.js';

const NAMED = /@import\s+(?:url\(\s*)?["']([^"']+)["']|\bcomposes\s*:[^;}]*?\bfrom\s+["']([^"']+)["']|\burl\(\s*["']?([^"')]+)["']?\s*\)/g;

/** The files a sheet names that stand beside it: `@import './reset.css'`, `composes: card from './card.module.css'`, `url(./dots.svg)`. */
function namedIn(sheet: GraphNode, project: Project): string[] {
  const files: string[] = [];
  for (const [, imported, composed, address] of sheet.code.replace(/\/\*[^]*?\*\//g, '').matchAll(NAMED)) {
    const path = (imported ?? composed ?? address ?? '').replace(/[?#].*$/, '').trim();
    // an address of the web or of the page's own server, a package, a gradient of an SVG on the page (`url(#shade)`)
    if (!path || /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(path) || (address === undefined ? !isSheet(path) : !isPictureFile(path))) continue;
    const file = resolve(dirname(sheet.file), path);
    if (existsSync(file) && isInside(project.root, file)) files.push(file);
  }
  return files;
}

/** The files of a conversion with those that only its style sheets name, so that the output has all its sheets ask for; null when there are none. */
export function sheetFilesOut(nodes: readonly GraphNode[], project: Project): GraphNode[] | null {
  const known = new Set(nodes.map((node) => node.file));
  const out: GraphNode[] = [];
  const add = (node: GraphNode): void => {
    if (node.css) for (const file of namedIn(node, project)) {
      if (known.has(file)) continue;
      known.add(file);
      const rel = toPosix(relative(project.root, file));
      if (!isSheet(file)) out.push({ file, rel, code: '', deps: [], css: false, data: true, picture: true });
      else {
        const code = readSourceFile(project.root, file);
        const plain = plainSheet(file, code, project.root);
        add({ file, rel, code: 'css' in plain ? plain.css : '', deps: [], css: true, ...('why' in plain || file.endsWith('.sass') ? { raw: code } : {}) });
      }
    }
    out.push(node);
  };
  for (const node of nodes) add(node);
  return out.length > nodes.length ? out : null;
}
