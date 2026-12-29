import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import vm from 'node:vm';
import { loadNativeHelper } from '../native-helpers.js';
import { KIT } from '../native.js';

type Exports = Record<string, unknown>;

/** What the tests ask of a canvas on no screen. */
export interface CanvasLike {
  width: number;
  height: number;
  getContext(kind: string, settings?: object): object | null;
  toDataURL(type?: string, quality?: number): string;
}

let packages: Promise<Exports> | null = null;

/** Bundles a file of the kit's packages for Node and runs it. */
async function fromKit(contents: string, given: Exports = {}): Promise<Exports> {
  const made = await build({ stdin: { contents, resolveDir: KIT ?? '', loader: 'js' }, bundle: true, write: false, format: 'cjs', platform: 'neutral', mainFields: ['module', 'main'], external: Object.keys(given), logLevel: 'silent' });
  const module = { exports: {} as Exports };
  vm.runInThisContext(`(function (module, exports, require) {${made.outputFiles[0]?.text ?? ''}\n})`, { filename: 'kit.js' })(module, module.exports, (name: string) => given[name]);
  return module.exports;
}

/**
 * What the canvas helpers import, with Skia's own C++ behind it (canvaskit-wasm, as Skia's web build uses it), drawing on
 * the CPU. The letters are those of the font canvaskit brings, where each is 0.6 of the size wide.
 */
export function skiaPackages(): Promise<Exports> {
  return (packages ??= (async () => {
    const script = join(KIT ?? '', 'node_modules', 'canvaskit-wasm', 'bin', 'full', 'canvaskit.js');
    const load = createRequire(script)(script) as (options: object) => Promise<{ Typeface: { GetDefault(): unknown } }>;
    const canvaskit = await load({ locateFile: (file: string) => join(script, '..', file) });
    const own = await fromKit(`
      export * from '@shopify/react-native-skia/lib/module/skia/types';
      export { JsiSkApi } from '@shopify/react-native-skia/lib/module/skia/web/JsiSkia.js';
      export { JsiSkTypeface } from '@shopify/react-native-skia/lib/module/skia/web/JsiSkTypeface.js';`);
    const Skia = (own.JsiSkApi as (canvaskit: unknown) => { Surface: { Make: unknown }; Font: unknown; FontMgr: unknown })(canvaskit);
    const face = new (own.JsiSkTypeface as new (canvaskit: unknown, face: unknown) => unknown)(canvaskit, canvaskit.Typeface.GetDefault());
    const { default: normalize } = (await fromKit(`export { default } from '@react-native/normalize-colors';`)) as { default: (color: unknown) => number | null };
    return {
      '@shopify/react-native-skia': {
        ...own,
        Skia: Object.assign(Object.create(Skia as object) as object, {
          // no graphics card here: the surface that is off the screen is the one in memory
          Surface: { MakeOffscreen: (width: number, height: number) => (Skia.Surface as unknown as { Make(w: number, h: number): unknown }).Make(width, height) },
          FontMgr: { System: () => ({ countFamilies: () => 0, getFamilyName: () => '', matchFamilyStyle: () => face }) },
        }),
      },
      'react-native': {
        Platform: { OS: 'android' },
        Image: { resolveAssetSource: (source: unknown) => source },
        // as React Native does it: alpha first, and undefined for what is not a colour
        processColor: (css: unknown) => {
          const color = normalize(css);
          return color === null || color === undefined ? undefined : ((color << 24) | (color >>> 8)) >>> 0;
        },
      },
    };
  })());
}

/** A helper of native-runtime/ that draws, on Skia itself. */
export async function loadDrawing<T extends object>(piece: string, more: Exports = {}): Promise<T> {
  return loadNativeHelper<T>(piece, { ...(await skiaPackages()), ...more });
}
