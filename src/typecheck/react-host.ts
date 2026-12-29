import { join } from 'node:path';
import ts from 'typescript';
import { MORPH_ROOT } from './host.js';
import { sourceHost } from './library-files.js';

/** React's own packages, whose types stand in packages beside them. */
const REACT = /^react(?:-dom)?(?:\/|$)/;

/**
 * The packages whose types Morph has itself: React's own (which stand in packages beside them), and the libraries whose
 * types a component's props are most often written with (`VariantProps<typeof buttonVariants>`,
 * `React.ComponentProps<typeof Dialog.Content>`).
 */
const KNOWN = /^(?:react(?:-dom)?|class-variance-authority|clsx|radix-ui|@radix-ui\/react-[a-z-]+|motion|framer-motion|lucide-react)(?:\/|$)/;

/**
 * The host a project's React source is read with (sourceHost). A project in JavaScript, or one whose packages are not
 * installed, has no types of React: Morph's are read for it then. Without them every state and ref of the project would
 * be `any`, and a target that has to write a type down would have none. The same goes for the libraries of KNOWN: a
 * component that comes from a registry lands in a Vue project, where nobody has installed Radix.
 */
export function reactSourceHost(options: ts.CompilerOptions, root: string, instead?: ReadonlyMap<string, string>): ts.CompilerHost {
  const host = sourceHost(options, instead);
  const cache = ts.createModuleResolutionCache(root, (file) => host.getCanonicalFileName(file), options);
  const typed = (found: ts.ResolvedModuleWithFailedLookupLocations): boolean => !!found.resolvedModule && /\.[cm]?tsx?$/.test(found.resolvedModule.extension);
  /** the node_modules folders Morph's copies were taken from */
  const taken = new Set<string>();
  const folder = (file: string): string => file.replace(/\\/g, '/').replace(/(\/node_modules\/).*$/, '$1');
  // Radix's parts are packages of their own that only `radix-ui` is sure to find
  let radix: string | null | undefined;
  const own = (name: string, settings: ts.CompilerOptions, redirected: ts.ResolvedProjectReference | undefined, mode: ts.ResolutionMode): ts.ResolvedModuleWithFailedLookupLocations => {
    const from = (file: string, wanted: string): ts.ResolvedModuleWithFailedLookupLocations => ts.resolveModuleName(wanted, file, settings, host, undefined, redirected, mode);
    const direct = from(join(MORPH_ROOT, 'source.ts'), name);
    if (direct.resolvedModule || !name.startsWith('@radix-ui/')) return direct;
    radix ??= from(join(MORPH_ROOT, 'source.ts'), 'radix-ui').resolvedModule?.resolvedFileName ?? null;
    return radix ? from(radix, name) : direct;
  };
  host.resolveModuleNameLiterals = (literals, containingFile, redirected, settings, containingSourceFile) =>
    literals.map((literal) => {
      const mode = ts.getModeForUsageLocation(containingSourceFile, literal, settings);
      const found = ts.resolveModuleName(literal.text, containingFile, settings, host, cache, redirected, mode);
      // one React for the whole program: a library of Morph's beside a project's own React reads the project's types, or
      // no component of the library would be one for the project's JSX
      if (REACT.test(literal.text) && taken.has(folder(containingFile))) {
        const theirs = ts.resolveModuleName(literal.text, join(root, 'source.ts'), settings, host, cache, redirected, mode);
        if (typed(theirs)) return theirs;
      }
      if (typed(found) || !KNOWN.test(literal.text)) return found;
      const ours = own(literal.text, settings, redirected, mode);
      if (!ours.resolvedModule) return found;
      taken.add(folder(ours.resolvedModule.resolvedFileName));
      return ours;
    });
  return host;
}
