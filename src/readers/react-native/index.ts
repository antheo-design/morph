import type { FormReader } from '../../form/types.js';
import { readReact } from '../react/index.js';

/**
 * React Native is React: the same reader reads it. Its parts (View, Text, Pressable) stay components here; what they stand
 * for on a page is Proof's to say (src/proof/phone).
 */
export const readReactNative: FormReader = (input) => ({ ...readReact(input), source: 'react-native' });
