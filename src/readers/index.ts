import type { FormReader, FormSource } from '../form/types.js';
import { readAngular } from './angular/index.js';
import { readReact } from './react/index.js';
import { readReactNative } from './react-native/index.js';
import { readSvelte } from './svelte/index.js';
import { readVue } from './vue/index.js';

/** The reader of each framework whose files can be read into the neutral form. */
export const READERS: Partial<Record<FormSource, FormReader>> = { react: readReact, 'react-native': readReactNative, vue: readVue, svelte: readSvelte, angular: readAngular };
