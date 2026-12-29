import type { NativePass } from './plan.js';
import { librariesPass } from './libraries/index.js';
import { elementsPass, handsPass } from './elements/index.js';
import { lookPass } from './look/index.js';
import { browserPass } from './browser/index.js';
import { motionPass } from './motion/index.js';
import { skinPass } from './skin/index.js';

/** The passes, in the order they analyse and apply. Each sees the decisions of those before it. */
export const NATIVE_PASSES: readonly NativePass[] = [librariesPass, elementsPass, lookPass, browserPass, motionPass, skinPass, handsPass];
