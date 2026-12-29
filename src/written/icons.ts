import * as t from '@babel/types';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isAliased, type Project } from '../analyzer/deps.js';
import { parseSource, traverse } from '../analyzer/parse.js';
import type { GraphNode } from '../pipeline.js';
import { inOneLine } from './changes.js';
import { nameOf } from './exports.js';
import { written, type WrittenPackage } from './packages.js';

/**
 * Icons of React packages as components of the project: an icon is a drawing and the attributes it is given, and the
 * package that is installed has both. What is written is a component for each icon that is asked for (written/index.ts):
 *
 *     import { ChevronLeftIcon } from '@heroicons/react/24/outline'   →   export function ChevronLeftIcon({ title, titleId, ...props }) { return <svg … {...props}>…</svg>; }
 */
interface Library {
  /** the file of the package that draws an icon, by the rest of the import's path and the icon's name */
  files: (rest: string, name: string) => string[];
  /** the icon in the file, as a component; null where it is not drawn as the package's others are */
  read: (code: string, name: string) => string | null;
}

const LIBRARIES: readonly [RegExp, Library][] = [
  [/^@radix-ui\/react-icons()$/, { files: () => ['dist/react-icons.esm.js'], read: (code, name) => drawn(name, functionAt(code, new RegExp(`\\bvar ${name} = (?:/\\*#__PURE__\\*/\\s*)?forwardRef\\(`))) }],
  [/^@heroicons\/react\/(\d+\/(?:outline|solid))$/, { files: (rest, name) => [`${rest}/esm/${name}.js`], read: (code, name) => drawn(name, functionAt(code, /(?=function \w+\()/)) }],
  [
    /^@remixicon\/react()$/,
    {
      files: () => ['index.mjs'],
      read: (code, name) => {
        const local = new RegExp(`[{,]([\\w$]+) as ${name}[,}]`).exec(code)?.[1];
        return local ? drawn(name, functionAt(code, new RegExp(`(?:const |,)${local.replaceAll('$', '\\$')}=(?=\\()`))) : null;
      },
    },
  ],
  [/^react-icons\/(\w+)$/, { files: (rest) => [`${rest}/index.mjs`, `${rest}/index.esm.js`], read: (code, name) => fromTree(name, new RegExp(`function ${name}\\s*\\(props\\)\\s*\\{\\s*return GenIcon\\((\\{.*\\})\\)\\(props\\)`).exec(code)?.[1]) }],
  [/^@tabler\/icons-react()$/, { files: (_, name) => [`dist/esm/icons/${name}.mjs`, `dist/esm/icons/${name}.js`], read: fromNodes }],
];

/** The types these packages have for an icon. */
export const ICON_TYPES = new Set(['IconType', 'RemixiconComponentType', 'TablerIcon']);

/** The icons the files of a project ask for, by the packages they come from. */
export function iconPackages(nodes: readonly GraphNode[], project: Project): Map<string, WrittenPackage> {
  const asked = new Map<string, { names: Set<string>; from: string }>();
  for (const node of nodes) {
    if (node.css || node.data || !/icon/i.test(node.code)) continue;
    for (const s of parseSource(node.code, node.file).program.body) {
      if (!(t.isImportDeclaration(s) || t.isExportNamedDeclaration(s)) || !s.source || isAliased(s.source.value, project)) continue;
      const source = s.source.value;
      if (!LIBRARIES.some(([of]) => of.test(source))) continue;
      const { names } = asked.get(source) ?? asked.set(source, { names: new Set(), from: node.file }).get(source)!;
      for (const one of s.specifiers) if (t.isImportSpecifier(one)) names.add(nameOf(one.imported));
        else if (t.isExportSpecifier(one)) names.add(one.local.name);
    }
  }
  const out = new Map<string, WrittenPackage>();
  for (const [source, { names, from }] of asked) {
    const parts = [...names].flatMap((name) => iconOf(source, name, from) ?? []);
    if (parts.length) out.set(source, written(`import type { ComponentType, SVGProps } from 'react';\n\n${parts.join('\n\n')}\n`, false, 'tsx'));
  }
  return out;
}

function iconOf(source: string, name: string, from: string): string | null {
  if (ICON_TYPES.has(name)) return `export type ${name} = ComponentType<SVGProps<SVGSVGElement> & { size?: number | string; title?: string }>;`;
  for (const [of, { files, read }] of LIBRARIES) {
    const rest = of.exec(source)?.[1];
    if (rest === undefined) continue;
    const root = packageAt(source.slice(0, rest ? -rest.length - 1 : undefined), from);
    const file = root ? files(rest, name).map((one) => join(root, one)).find((one) => existsSync(one)) : undefined;
    return file ? read(readFileSync(file, 'utf8'), name) : null;
  }
  return null;
}

/** Where a package is installed for a file. */
function packageAt(name: string, file: string): string | null {
  for (let at = dirname(file); ; at = dirname(at)) {
    const root = join(at, 'node_modules', name);
    if (existsSync(root)) return root;
    if (dirname(at) === at) return null;
  }
}

/** The text of the function that stands after what is looked for. */
function functionAt(code: string, before: RegExp): string | null {
  const found = before.exec(code);
  if (!found) return null;
  const start = found.index + found[0].length;
  let depth = 0;
  for (let i = start, body = false; i < code.length; i++) {
    const c = code[i]!;
    if (c === '"' || c === "'" || c === '`') {
      for (i++; code[i] !== c && i < code.length; i++) if (code[i] === '\\') i++;
      continue;
    }
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c) && --depth === 0) {
      // the parameters end first, then the body: a block, or the call an arrow gives back
      if (body) return code.slice(start, i + 1);
      body = true;
    }
  }
  return null;
}

const NOTE = (name: string): string => `/** ${name}, as its package draws it. */`;

/** An icon that is a function calling `createElement('svg', …)`. */
function drawn(name: string, code: string | null): string | null {
  if (!code) return null;
  const ast = parseSource(`(${code});`, 'icon.jsx');
  let params: string | null = null;
  let svg: t.CallExpression | null = null;
  traverse(ast, {
    Function(path) {
      const [first] = path.node.params;
      if (t.isObjectPattern(first)) {
        for (const p of first.properties) {
          const local = t.isRestElement(p) ? p.argument : t.isAssignmentPattern(p.value) ? p.value.left : p.value;
          const wanted = t.isRestElement(p) ? 'props' : t.isIdentifier(p.key) ? p.key.name : null;
          if (!t.isIdentifier(local) || !wanted) return path.stop();
          if (local.name !== wanted) path.scope.rename(local.name, wanted);
          if (t.isObjectProperty(p)) p.shorthand = true;
        }
        params = inOneLine(first);
      } else if (t.isIdentifier(first, { name: '_ref' })) {
        // (Babel's older output of `({ color = 'currentColor', ...props })`)
        params = /color = _ref\$color === void 0 \? 'currentColor' : _ref\$color/.test(code) ? "{ color = 'currentColor', ...props }" : null;
      }
    },
    CallExpression(path) {
      if (!isCreate(path.node) || !t.isStringLiteral(path.node.arguments[0], { value: 'svg' })) return;
      svg = path.node;
      path.stop();
    },
  });
  const markup = params && svg ? elementOf(svg) : null;
  if (!params || !markup) return null;
  const own = [...(params as string).matchAll(/\b(size|title|titleId)\b/g)].map((m) => `${m[1]}?: ${m[1] === 'size' ? 'number | string' : 'string'}`);
  return `${NOTE(name)}\nexport function ${name}(${params}: SVGProps<SVGSVGElement>${own.length ? ` & { ${[...new Set(own)].join('; ')} }` : ''}) {\n  return ${markup};\n}`;
}

const isCreate = (node: t.Node): node is t.CallExpression => t.isCallExpression(node) && (t.isIdentifier(node.callee, { name: 'createElement' }) || (t.isMemberExpression(node.callee) && t.isIdentifier(node.callee.property, { name: 'createElement' })));

/** `createElement('path', { d })` as `<path d="…" />`; null where something else than elements, attributes and values is in it. */
function elementOf(call: t.CallExpression): string | null {
  const [tag, given, ...inside] = call.arguments;
  if (!t.isStringLiteral(tag)) return null;
  const attributes = given && !t.isNullLiteral(given) ? attributesOf(given) : [];
  const children = inside.map((child): string | null => {
    if (isCreate(child)) return elementOf(child);
    if (t.isNullLiteral(child)) return '';
    if (t.isIdentifier(child)) return `{${child.name}}`;
    if (!t.isConditionalExpression(child) || !t.isIdentifier(child.test) || !isCreate(child.consequent) || !t.isNullLiteral(child.alternate)) return null;
    const shown = elementOf(child.consequent);
    return shown && `{${child.test.name} ? ${shown} : null}`;
  });
  if (!attributes || children.includes(null)) return null;
  const open = [tag.value, ...attributes].join(' ');
  return children.length ? `<${open}>${children.join('')}</${tag.value}>` : `<${open} />`;
}

function attributesOf(given: t.Node): string[] | null {
  if (t.isIdentifier(given)) return [`{...${given.name}}`];
  if (t.isCallExpression(given)) {
    const all = given.arguments.map(attributesOf);
    return all.includes(null) ? null : all.flatMap((one) => one ?? []);
  }
  if (!t.isObjectExpression(given)) return null;
  const out = given.properties.map((p): string | null => {
    if (t.isSpreadElement(p)) return t.isIdentifier(p.argument) ? `{...${p.argument.name}}` : null;
    if (!t.isObjectProperty(p) || p.computed || !(t.isIdentifier(p.key) || t.isStringLiteral(p.key))) return null;
    const name = nameOf(p.key);
    // (the element is asked for by no icon of these)
    if (name === 'ref' || name === 'key') return '';
    if (name === 'className') return classOf(p.value);
    return attribute(name, t.isStringLiteral(p.value) || t.isNumericLiteral(p.value) ? p.value.value : t.isExpression(p.value) ? p.value : null);
  });
  return out.includes(null) ? null : out.filter((one): one is string => !!one);
}

/** `"remixicon " + (className || "")` */
const classOf = (value: t.Node): string | null => (t.isExpression(value) ? `className={${inOneLine(value)}}` : null);

function attribute(name: string, value: unknown): string | null {
  if (typeof value === 'string' && !/["{}\\\n]/.test(value)) return `${name}="${value}"`;
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return `${name}={${JSON.stringify(value)}}`;
  return t.isNode(value) ? `${name}={${inOneLine(value)}}` : null;
}

interface Tree {
  tag: string;
  attr?: Record<string, unknown>;
  child?: Tree[];
}

function treeOf({ tag, attr = {}, child = [] }: Tree): string | null {
  const attributes = Object.entries(attr).map(([name, value]) => attribute(name, value));
  const children = child.map(treeOf);
  if (attributes.includes(null) || children.includes(null)) return null;
  const open = [tag, ...attributes].join(' ');
  return children.length ? `<${open}>${children.join('')}</${tag}>` : `<${open} />`;
}

/** react-icons has an icon as data, which its `IconBase` draws. */
function fromTree(name: string, data: string | undefined): string | null {
  if (!data) return null;
  let tree: Tree;
  try {
    tree = JSON.parse(data) as Tree;
  } catch {
    return null;
  }
  const attributes = Object.entries(tree.attr ?? {}).map(([key, value]) => attribute(key, value));
  const children = (tree.child ?? []).map(treeOf);
  if (attributes.includes(null) || children.includes(null)) return null;
  return `${NOTE(name)}
export function ${name}({ size, title, color, style, children, ...props }: SVGProps<SVGSVGElement> & { size?: number | string; title?: string }) {
  return <svg stroke="currentColor" fill="currentColor" strokeWidth="0" ${attributes.join(' ')} {...props} color={color} style={{ color, ...style }} height={size || '1em'} width={size || '1em'} xmlns="http://www.w3.org/2000/svg">{title ? <title>{title}</title> : null}${children.join('')}{children}</svg>;
}`;
}

/** Tabler has an icon as a list of `[tag, attributes]`, outlined or filled. */
function fromNodes(code: string, name: string): string | null {
  const made = /createReactComponent\(\s*["'](outline|filled)["'],\s*["']([\w-]+)["']/.exec(code);
  const ast = made ? parseSource(code, 'icon.js') : null;
  let list: t.ArrayExpression | null = null;
  if (ast) t.traverseFast(ast, (n) => void (t.isVariableDeclarator(n) && t.isIdentifier(n.id, { name: '__iconNode' }) && t.isArrayExpression(n.init) && (list = n.init)));
  if (!made || !list) return null;
  const children = (list as t.ArrayExpression).elements.map((one) => {
    const [tag, given] = t.isArrayExpression(one) ? one.elements : [];
    const attributes = t.isStringLiteral(tag) && given ? attributesOf(given) : null;
    return attributes && t.isStringLiteral(tag) ? `<${[tag.value, ...attributes].join(' ')} />` : null;
  });
  if (children.includes(null)) return null;
  const [, kind, id] = made;
  const painted = kind === 'filled' ? 'fill={color} stroke="none"' : 'fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round"';
  return `${NOTE(name)}
export function ${name}({ color = 'currentColor', size = 24, ${kind === 'filled' ? '' : 'stroke = 2, '}title, className, children, ...props }: Omit<SVGProps<SVGSVGElement>, 'stroke'> & { size?: number | string; stroke?: number | string; title?: string }) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" ${painted} className={['tabler-icon', 'tabler-icon-${id}', className].join(' ')} {...props}>{title ? <title key="svg-title">{title}</title> : null}${children.join('')}{children}</svg>;
}`;
}
