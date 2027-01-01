import type { FormReader, FormSource } from '../form/types.js';
import { ANGULAR_PACKAGES } from '../targets/angular/available.js';
import { MorphError } from '../utils/errors.js';

/**
 * The reader of each framework whose files can be read into the neutral form, each loaded when it is asked for. The one of
 * Angular needs Angular's own compiler, an optional dependency npm leaves out on a Node version Angular does not accept:
 * nothing that does without Angular may load it.
 */
const READERS: Partial<Record<FormSource, () => Promise<FormReader>>> = {
  react: async () => (await import('./react/index.js')).readReact,
  'react-native': async () => (await import('./react-native/index.js')).readReactNative,
  vue: async () => (await import('./vue/index.js')).readVue,
  svelte: async () => (await import('./svelte/index.js')).readSvelte,
  angular: async () => (await import('./angular/index.js').catch(withoutAngular)).readAngular,
};

/** The reader of a framework; null when Morph cannot read it. Throws a `MorphError` where Angular's packages are missing. */
export async function readerOf(framework: FormSource): Promise<FormReader | null> {
  return (await READERS[framework]?.()) ?? null;
}

/** Says which packages to add in place of Node's message about a file nobody asked for. Any other failure stays as it is. */
export function withoutAngular(error: unknown): never {
  const { code, message } = error instanceof Error ? (error as NodeJS.ErrnoException) : { code: undefined, message: '' };
  if (code !== 'ERR_MODULE_NOT_FOUND' || !/'@angular\//.test(message)) throw error;
  throw new MorphError('angular-missing', `Reading Angular files needs the optional packages ${ANGULAR_PACKAGES.join(', ')}, which are not installed here. npm leaves them out on a Node version Angular does not accept. Update Node, or install them by name.`);
}
