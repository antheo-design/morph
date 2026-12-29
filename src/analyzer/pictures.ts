import { existsSync, readFileSync, statSync } from 'node:fs';
import { posix, relative, resolve } from 'node:path';
import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { GraphNode } from '../pipeline.js';
import type { Diagnostic, EmittedFile, Target } from '../types.js';
import { changed, type Change } from '../written/changes.js';
import { isInside, toPosix } from '../utils/fs-safe.js';
import { resolveLocal, type Project } from './deps.js';
import { parseSource, traverse } from './parse.js';
import { svgAsMarkup } from './svg-markup.js';

/**
 * Files that code imports and that are no code: `import photo from './photo.png'`. A bundler puts them beside the page and
 * gives the code their address (Vite, Create React App) or an object with the address in it (`photo.src`, Next.js). They go
 * into the output as they are. A drawing that is used as a component (`<Logo />`, `./logo.svg?react`) is written out as one.
 */
const FILE = /\.(?:png|jpe?g|jfif|gif|webp|avif|bmp|ico|svg|mp4|webm|mov|m4v|ogv|mp3|wav|ogg|oga|m4a|aac|flac|pdf|woff2?|ttf|otf|eot)$/i;
const MEDIA = /\.(?:mp4|webm|mov|m4v|ogv|mp3|wav|ogg|oga|m4a|aac|flac)$/i;
/** What Vite's plugins and Next's take behind the name of a file. */
const ASKS = /\?(url|react|component)$/;

export const isPictureFile = (file: string): boolean => FILE.test(file);

/** The largest file that is put into the output; a larger one stays where it is, and that is said. */
const LARGEST = 8 * 2 ** 20;

/** The file an import of a picture means: beside the code, by an alias, or in the folder `public`, which a page has at `/`. */
export function pictureOf(from: string, source: string, project: Project): string | null {
  const plain = source.replace(ASKS, '');
  if (!FILE.test(plain)) return null;
  const local = resolveLocal(from, plain, project);
  if (local) return local;
  if (!plain.startsWith('/')) return null;
  const open = resolve(project.root, 'public', `.${plain}`);
  return existsSync(open) && isInside(project.root, open) ? open : null;
}

/** What an Angular project has to be told about pictures that code imports: their type here, how its build takes them in a note. */
export function angularPictures(files: readonly EmittedFile[], diagnostics: Diagnostic[]): EmittedFile[] {
  const endings = [...new Set(files.filter((f) => f.kind === 'asset').map((f) => f.path.slice(f.path.lastIndexOf('.'))))].sort();
  if (!endings.length) return [];
  diagnostics.push({ code: 'angular-loader', severity: 'info', message: `Angular's build has to be told what an imported picture is: "loader": { ${endings.map((ending) => `"${ending}": "file"`).join(', ')} } among the options of the build in angular.json.`, target: 'angular' });
  return [{ path: 'pictures.d.ts', contents: endings.map((ending) => `declare module '*${ending}' {\n  const address: string;\n  export default address;\n}\n`).join('\n'), kind: 'module' }];
}

/** A picture as a file of the output. */
export function pictureFile(node: GraphNode, diagnostics: Diagnostic[], target: Target): EmittedFile[] {
  const { size } = statSync(node.file);
  if (size > LARGEST) {
    diagnostics.push({ code: 'file-not-carried', severity: 'warning', message: `${node.rel} is ${Math.round(size / 2 ** 20)} MB and is not written with the output: copy it to the same place there.`, file: node.rel, target });
    return [];
  }
  return [{ path: node.rel, contents: readFileSync(node.file).toString('base64'), encoding: 'base64', kind: 'asset' }];
}

interface Uses {
  /** elements that are named by the import: `<Logo />` */
  tags: NodePath<t.JSXIdentifier>[];
  /** every other place it is read */
  reads: NodePath<t.Identifier>[];
}

/**
 * The files of a conversion with every import of a picture as an address, whatever the project's bundler makes of it; null
 * when none is imported. `photo.src` is that address, `photo.width` the width the file says it has.
 */
export function picturesOut(nodes: readonly GraphNode[], project: Project, target: Target, diagnostics: Diagnostic[]): { nodes: GraphNode[]; project: Project } | null {
  const pictures = new Map(nodes.filter((node) => node.picture).map((node) => [node.file, node]));
  if (!pictures.size) return null;
  const rewritten = new Map(project.rewritten);
  const added = new Map<string, GraphNode>();
  const taken = new Set(nodes.map((node) => node.rel));
  const isPhone = target === 'react-native';

  /** A file written for a picture, beside it: `logo-svg.tsx` for `logo.svg`. */
  const beside = (picture: GraphNode, what: string, ending: string, make: () => { code: string; isAddress?: true } | null): string | null => {
    const key = `${picture.file}\0${what}`;
    const known = added.get(key);
    if (known) return known.file;
    const made = make();
    if (!made) return null;
    const base = picture.rel.replace(/\.(\w+)$/, `-$1${what}`);
    let rel = `${base}.${ending}`;
    for (let n = 2; taken.has(rel) || existsSync(resolve(project.root, rel)); n++) rel = `${base}-${n}.${ending}`;
    taken.add(rel);
    const file = resolve(project.root, rel);
    rewritten.set(file, made.code);
    added.set(key, { file, rel, code: made.code, deps: made.isAddress ? [picture.file] : [], css: false, ...(made.isAddress ? { data: true, addressOf: picture.file } : {}) });
    return file;
  };
  const componentOf = (picture: GraphNode): string | null =>
    beside(picture, '', 'tsx', () => {
      const code = svgAsMarkup(readFileSync(picture.file, 'utf8'), picture.rel);
      return code === null ? null : { code };
    });
  const addressOf = (picture: GraphNode): string | null => beside(picture, isDrawing(picture) ? '-address' : '', 'ts', () => ({ code: phoneAddress(picture.rel), isAddress: true }));

  const out = nodes.map((node): GraphNode => {
    if (node.css || node.data) return node;
    const ast = parseSource(node.code, node.file);
    const changes: Change[] = [];
    // what is asked for by another name now is added below
    const deps = new Set(node.deps.filter((file) => !pictures.has(file)));
    const say = (severity: Diagnostic['severity'], code: string, message: string, at: t.Node): void => void diagnostics.push({ code, severity, message, file: node.rel, target, ...(at.loc ? { line: at.loc.start.line } : {}) });
    const pathTo = (file: string): string => {
      deps.add(file);
      return posix.relative(posix.dirname(node.rel), toPosix(relative(project.root, file)).replace(/\.tsx?$/, '')).replace(/^(?!\.)/, './');
    };
    traverse(ast, {
      ImportDeclaration(path) {
        const { source, specifiers } = path.node;
        const file = pictureOf(node.file, source.value, project);
        const picture = file ? pictures.get(file) : undefined;
        if (!picture) return;
        const asks = ASKS.exec(source.value)?.[1];
        const lines: string[] = [];
        for (const specifier of specifiers) {
          const local = specifier.local.name;
          const isPart = t.isImportSpecifier(specifier) && (t.isIdentifier(specifier.imported) ? specifier.imported.name : specifier.imported.value) === 'ReactComponent';
          const uses = usesOf(path, local);
          const isComponent = isDrawing(picture) && (isPart || (asks !== undefined && asks !== 'url') || uses.tags.length > 0);
          const component = isComponent ? componentOf(picture) : null;
          if (isComponent && component === null) say('error', 'svg-unread', `${picture.rel} could not be read as a drawing, so <${local}> shows nothing.`, specifier);
          if (component !== null) {
            lines.push(`import ${local} from '${pathTo(component)}';`);
            continue;
          }
          const pictured = isPhone && isDrawing(picture) ? shownAsDrawing(uses) : null;
          if (pictured) {
            changes.push(...pictured.changes(`${local[0]?.toUpperCase()}${local.slice(1)}Drawing`));
            const drawing = pictured.count ? componentOf(picture) : null;
            if (drawing) lines.push(`import ${local[0]?.toUpperCase()}${local.slice(1)}Drawing from '${pathTo(drawing)}';`);
            if (!pictured.left.length) continue;
            say('warning', 'native-image', `${picture.rel} is handed on as an address, and an <img> of a phone draws no SVG file: use it as a component where it is shown, or a picture of another kind.`, pictured.left[0]?.node ?? specifier);
          }
          if (isPhone && MEDIA.test(picture.file)) say('warning', 'native-media-file', `${picture.rel} comes with the app. Its address plays while the app is developed; in a release build for Android give the player the file itself: require('${posix.relative(posix.dirname(node.rel), picture.rel).replace(/^(?!\.)/, './')}').`, specifier);
          changes.push(...membersOf(uses.reads, picture, say));
          const address = isPhone ? addressOf(picture) : null;
          lines.push(`import ${local} from '${address ? pathTo(address) : pathTo(picture.file)}';`);
        }
        if (!specifiers.length) lines.push(isPhone ? '' : `import '${pathTo(picture.file)}';`);
        changes.push({ start: path.node.start ?? 0, end: path.node.end ?? 0, text: lines.join(' ') });
      },
      // a file of pictures: `export { default as logo } from './logo.svg'`
      ExportNamedDeclaration(path) {
        const { source, specifiers } = path.node;
        const file = source ? pictureOf(node.file, source.value, project) : null;
        const picture = file ? pictures.get(file) : undefined;
        if (!source || !picture) return;
        const lines = specifiers.flatMap((specifier) => {
          if (!t.isExportSpecifier(specifier)) return [];
          const name = t.isIdentifier(specifier.exported) ? specifier.exported.name : specifier.exported.value;
          const isComponent = isDrawing(picture) && (specifier.local.name === 'ReactComponent' || /\?(?:react|component)$/.test(source.value));
          const component = isComponent ? componentOf(picture) : null;
          if (isComponent && component === null) say('error', 'svg-unread', `${picture.rel} could not be read as a drawing, so <${name}> shows nothing.`, specifier);
          if (!isComponent && isPhone && isDrawing(picture)) say('warning', 'native-image', `${picture.rel} is handed on as an address, and an <img> of a phone draws no SVG file: use it as a component where it is shown, or a picture of another kind.`, specifier);
          const from = component ?? (isPhone ? addressOf(picture) : null) ?? picture.file;
          return [`export { default as ${name} } from '${pathTo(from)}';`];
        });
        changes.push({ start: path.node.start ?? 0, end: path.node.end ?? 0, text: lines.join(' ') });
      },
    });
    if (!changes.length) return node;
    const code = changed(node.code, changes);
    rewritten.set(node.file, code);
    return { ...node, code, deps: [...deps] };
  });
  // dependencies stand before what asks for them; a drawing that is only used as a component is in no output
  const files = [...added.values()];
  const asked = new Set([...files, ...out].flatMap((node) => node.deps));
  const code = out.filter((node) => !node.picture);
  return { nodes: [...out.filter((node) => node.picture && asked.has(node.file)), ...files, ...code], project: { ...project, rewritten } };
}

const isDrawing = ({ file }: GraphNode): boolean => /\.svg$/i.test(file);

function usesOf(path: NodePath<t.ImportDeclaration>, local: string): Uses {
  const uses: Uses = { tags: [], reads: [] };
  for (const use of path.scope.getBinding(local)?.referencePaths ?? []) {
    if (use.isJSXIdentifier()) uses.tags.push(use);
    else if (use.isIdentifier()) uses.reads.push(use);
  }
  return uses;
}

/** `photo.src` is the address itself; `photo.width` and `photo.height` are read from the file. */
function membersOf(reads: readonly NodePath<t.Identifier>[], picture: GraphNode, say: (severity: Diagnostic['severity'], code: string, message: string, at: t.Node) => void): Change[] {
  const changes: Change[] = [];
  for (const read of reads) {
    const member = read.parent;
    if (!(t.isMemberExpression(member) || t.isOptionalMemberExpression(member)) || member.object !== read.node || member.computed || !t.isIdentifier(member.property)) continue;
    const put = (text: string): void => void changes.push({ start: member.start ?? 0, end: member.end ?? 0, text });
    const { name } = member.property;
    if (name === 'src') put(read.node.name);
    else if (name === 'width' || name === 'height') {
      const size = sizeOf(picture.file);
      if (size) put(String(size[name]));
      else say('warning', 'picture-size', `The ${name} of ${picture.rel} could not be read from the file: write it as a number.`, member);
    } else if (/^blur(?:DataURL|Width|Height)$/.test(name)) put('undefined');
  }
  return changes;
}

/** What `<img>` and next/image take that says how a page loads a picture, and nothing about how it looks. */
const LOADING = /^(?:loading|decoding|fetchPriority|priority|quality|placeholder|blurDataURL|unoptimized|sizes|srcSet|crossOrigin|referrerPolicy)$/;
const TAKEN = /^(?:alt|width|height|className|style|id|title|role|key|onClick|draggable|aria-[a-z]+|data-[\w-]+)$/;

/** `<img src={logo} alt="Acme" />` as the drawing itself, named by its `alt`: which of the uses can be, and how. */
function shownAsDrawing({ reads }: Uses): { count: number; left: NodePath[]; changes: (component: string) => Change[] } {
  const shown: { element: t.JSXOpeningElement; src: t.JSXAttribute; whole: t.JSXElement }[] = [];
  const left: NodePath[] = [];
  for (const read of reads) {
    const value = t.isMemberExpression(read.parent) && t.isIdentifier(read.parent.property, { name: 'src' }) ? read.parentPath : read;
    const src = value?.parentPath?.isJSXExpressionContainer() ? value.parentPath.parent : null;
    const element = value?.parentPath?.parentPath?.parent;
    const whole = value?.parentPath?.parentPath?.parentPath?.parent;
    const isTaken = t.isJSXAttribute(src) && t.isJSXIdentifier(src.name, { name: 'src' }) && t.isJSXOpeningElement(element) && t.isJSXElement(whole) && t.isJSXIdentifier(element.name) && /^(?:img|Image)$/.test(element.name.name) &&
      element.attributes.every((a) => a === src || (t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) && (LOADING.test(a.name.name) || TAKEN.test(a.name.name))));
    if (isTaken) shown.push({ element, src, whole });
    else left.push(read);
  }
  const changes = (component: string): Change[] =>
    shown.flatMap(({ element, src, whole }) => {
      const at = ({ start, end }: t.Node, text: string): Change => ({ start: start ?? 0, end: end ?? 0, text });
      const alt = element.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'alt' }));
      const isPlain = !alt || (t.isStringLiteral(alt.value) && !alt.value.value);
      const say = isPlain ? 'aria-hidden="true"' : 'role="img"';
      return [
        at(element.name, component),
        ...(whole.closingElement ? [at(whole.closingElement.name, component)] : []),
        at(src, say),
        ...(alt ? [isPlain ? at(alt, '') : at(alt.name, 'aria-label')] : []),
        ...element.attributes.filter((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) && LOADING.test(a.name.name)).map((a) => at(a, '')),
      ];
    });
  return { count: shown.length, left, changes };
}

/** On a phone the bundler gives a number for a file, where all code of the web asks for an address. */
const phoneAddress = (rel: string): string => `import { Image } from 'react-native';
import file from './${posix.basename(rel)}';

/** The address of ${posix.basename(rel)}, as a page has it: a phone's bundler gives a number for a file. */
const address: string = Image.resolveAssetSource(file)?.uri ?? '';

export default address;
`;

const TYPES: Readonly<Record<string, string>> = { jpg: 'image/jpeg', jfif: 'image/jpeg', svg: 'image/svg+xml', ico: 'image/x-icon', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', ogv: 'video/ogg', mp3: 'audio/mpeg', m4a: 'audio/mp4', oga: 'audio/ogg', ogg: 'audio/ogg', wav: 'audio/wav', aac: 'audio/aac', flac: 'audio/flac', pdf: 'application/pdf', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf' };

/** The same file for a page in a web view, which has no way to a file of the app: its address is the picture itself. */
export function pageAddress(file: string): string {
  const ending = file.slice(file.lastIndexOf('.') + 1).toLowerCase();
  return `const address = 'data:${TYPES[ending] ?? `image/${ending}`};base64,${readFileSync(file).toString('base64')}';\n\nexport default address;\n`;
}

/** The size a picture says it has: PNG, GIF, JPEG, WebP and SVG. */
export function sizeOf(file: string): { width: number; height: number } | null {
  const bytes = readFileSync(file);
  if (/\.svg$/i.test(file)) {
    const [open = ''] = /<svg\b[^>]*>/i.exec(bytes.toString('utf8')) ?? [];
    const side = (name: string): number => Number.parseFloat(new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`).exec(open)?.[1] ?? '');
    const [, , w, h] = (/\sviewBox\s*=\s*["']([^"']*)["']/.exec(open)?.[1] ?? '').trim().split(/[\s,]+/).map(Number);
    const [width, height] = [side('width') || w, side('height') || h];
    return width && height ? { width, height } : null;
  }
  if (bytes.length > 24 && bytes.readUInt32BE(0) === 0x89504e47) return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  if (bytes.length > 10 && bytes.toString('latin1', 0, 3) === 'GIF') return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  if (bytes.length > 30 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') {
    const kind = bytes.toString('latin1', 12, 16);
    if (kind === 'VP8X') return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) };
    if (kind === 'VP8 ') return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') {
      const packed = bytes.readUInt32LE(21);
      return { width: 1 + (packed & 0x3fff), height: 1 + ((packed >>> 14) & 0x3fff) };
    }
    return null;
  }
  if (bytes.length > 4 && bytes.readUInt16BE(0) === 0xffd8) {
    for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff; at += 2 + bytes.readUInt16BE(at + 2)) {
      const kind = bytes[at + 1] ?? 0;
      // a frame: all of C0 to CF but the tables and the arithmetic coding among them
      if (kind >= 0xc0 && kind <= 0xcf && kind !== 0xc4 && kind !== 0xc8 && kind !== 0xcc) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    }
  }
  return null;
}
