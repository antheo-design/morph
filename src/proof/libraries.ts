/**
 * Packages that publish the same thing for each framework. The proof does not look inside a package; it takes for
 * granted that the counterparts listed here do the same, and says so in every report that rests on it.
 */
interface Family {
  name: string;
  packages: RegExp;
  /** the common name of an export */
  common?: (from: string, imported: string) => string;
}

const pascal = (s: string): string => s.replace(/(^|-)(\w)/g, (_, __, c: string) => c.toUpperCase());

const FAMILIES: Family[] = [
  // Angular's icons carry a prefix: LucideX, provideLucideIcon
  { name: 'lucide', packages: /^(lucide-react|lucide-react-native|lucide-vue-next|lucide-svelte|@lucide\/(vue|svelte|angular))$/, common: (_, i) => i.replace(/^Lucide(?=[A-Z])/, '').replace(/Icon$/, '') },
  { name: 'motion', packages: /^(framer-motion|motion|motion\/react|motion-v|motion\/react-client)$/ },
  // `import * as Dialog from '@radix-ui/react-dialog'`, `{ Dialog } from 'radix-ui'` and `{ DialogRoot } from 'reka-ui'`
  { name: 'radix', packages: /^(radix-ui|reka-ui|bits-ui|@radix-ui\/react-[\w-]+|@radix-ng\/primitives(\/[\w-]+)?)$/, common: (from, i) => (i === '*' ? pascal(from.replace(/^@radix-ui\/react-/, '')) : i) },
  // the parts of the first version are members of another one: `Menu.Button` is `MenuButton`
  { name: 'headlessui', packages: /^@headlessui\/react$/ },
  { name: 'ui-sdk', packages: /^@ui-sdk\/(react|vue|svelte|angular)(\/.*)?$/ },
];

export interface Known {
  family: string;
  /** the name of the export in every member of the family */
  name: string;
}

export function knownPackage(from: string, imported: string): Known | null {
  const f = FAMILIES.find((x) => x.packages.test(from));
  return f ? { family: f.name, name: f.common ? f.common(from, imported) : imported } : null;
}

export const isPackage = (from: string): boolean => !/^(\.{1,2}\/|[@~]\/|\/|#)/.test(from) && from !== '.' && from !== '..';

/** A path without what an alias, a converted extension and a naming habit change: `@/lib/utils` and `../lib/utils`. */
function segments(path: string): string[] {
  return path
    .replace(/\.(component|directive)?\.?(tsx?|jsx?|mjs|vue|svelte)$/, '')
    .split('/')
    .filter((s) => s && s !== '.' && s !== '..' && s !== '@' && s !== '~' && s !== 'index')
    .map((s) => s.replace(/[-_.]/g, '').toLowerCase());
}

/** Whether two paths can lead to the same file: one ends with the other. */
export function samePath(a: string, b: string): boolean {
  const [x, y] = [segments(a), segments(b)];
  if (!x.length || !y.length) return x.length === y.length;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.every((s, i) => s === long[long.length - short.length + i]);
}

export const lastSegment = (path: string): string => segments(path).at(-1) ?? '';
