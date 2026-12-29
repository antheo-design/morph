import type { NativePass } from '../plan.js';
import { pressIcons } from './icons.js';
import { readImports, writeImports } from './imports.js';
import { hearTouches } from './layers.js';
import { namePartsAsOnTheWeb, planParts } from './parts.js';
import { findRedirects, holdRedirects, turnRedirects } from './redirects.js';
import { findStores, writeStores } from './stores.js';
import { convertPrimitives } from './ui-sdk.js';

/** Which module each import becomes, and the parts of a library that become others. */
export const librariesPass: NativePass = {
  name: 'libraries',
  analyse(ctx) {
    readImports(ctx);
    planParts(ctx);
    findStores(ctx);
    findRedirects(ctx);
  },
  apply(ctx) {
    hearTouches(ctx.conversion);
    convertPrimitives(ctx);
    namePartsAsOnTheWeb(ctx);
    writeImports(ctx);
    writeStores(ctx);
    turnRedirects(ctx);
  },
  // what goes around a whole element or component goes there last, when the other passes have written what is inside
  finish(conversion) {
    for (const ctx of conversion.files.values()) {
      pressIcons(ctx);
      holdRedirects(ctx);
    }
  },
};
