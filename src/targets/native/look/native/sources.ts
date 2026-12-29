import { kebabCase } from '../../../../ir/style.js';
import { SOURCES } from './text.js';

/** The CSS properties that say each property of React Native, where its name is not one of them. */
const SAID_BY: Readonly<Record<string, readonly string[]>> = {
  ...SOURCES,
  start: ['left'], end: ['right'], marginStart: ['margin-left'], marginEnd: ['margin-right'], paddingStart: ['padding-left'], paddingEnd: ['padding-right'],
  borderStartWidth: ['border-left-width'], borderEndWidth: ['border-right-width'], borderStartColor: ['border-left-color'], borderEndColor: ['border-right-color'],
  borderTopStartRadius: ['border-top-left-radius'], borderTopEndRadius: ['border-top-right-radius'], borderBottomEndRadius: ['border-bottom-right-radius'], borderBottomStartRadius: ['border-bottom-left-radius'],
  // a grid's own, and a row of one that opens and closes
  rows: ['grid-template-rows'], columns: ['grid-template-columns'], unfold: ['grid-template-rows'],
  borderStyle: ['border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style'], overflow: ['overflow-x', 'overflow-y'], opacity: ['opacity', 'visibility'], pointerEvents: ['pointer-events', 'visibility'], transform: ['transform', 'translate', 'rotate', 'scale'],
};

const PLACES: Readonly<Record<string, readonly string[]>> = { marginLeft: ['left'], marginStart: ['left'], marginRight: ['right', 'left', 'width'], marginEnd: ['right', 'left', 'width'], marginTop: ['top'], marginBottom: ['bottom', 'top', 'height'], right: ['left', 'width'], end: ['left', 'width'], bottom: ['top', 'height'], left: ['right', 'width'], start: ['right', 'width'], top: ['bottom', 'height'] };

/** What a property is also worked out from where a place is a share with points, which a phone has in two properties (box.ts). */
export const placedBy = (name: string): readonly string[] => PLACES[name] ?? [];

/** The CSS properties a property of React Native is worked out from in the first place. */
export const sourcesOf = (name: string): readonly string[] => SAID_BY[name] ?? [kebabCase(name)];
