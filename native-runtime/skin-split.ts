import type { ViewStyle } from 'react-native';
import { flatOf } from './skin-box';

/** What says where an element stands and how large it is: with a box around it, the box has to. */
const PLACE = /^(?:position|top|right|bottom|left|start|end|inset.*|margin.*|flex|flexGrow|flexShrink|flexBasis|alignSelf|width|height|min.*|max.*|aspectRatio|zIndex|transform|transformOrigin)$/;

export const isOfPlace = (name: string): boolean => PLACE.test(name);

/** A style that Reanimated writes to: it has to stay on the element. */
export const isAnimated = (style: any): boolean => typeof style === 'object' && style !== null && ('viewDescriptors' in style || 'initial' in style);

export const listOf = (style: any): any[] => (Array.isArray(style) ? style.flatMap(listOf) : style ? [style] : []);

/** A style in two: the place of an element, for the box around it, and how it looks. */
export function splitStyle(style: any): { around: ViewStyle; own: any } {
  const around: Record<string, unknown> = {};
  const [still, moving] = [{} as Record<string, unknown>, [] as any[]];
  if (typeof style === 'function') {
    for (const [name, value] of Object.entries(flatOf(style))) if (isOfPlace(name)) around[name] = value;
    return { around, own: (state: any) => splitStyle(style(state)).own };
  }
  const list = listOf(style);
  for (const [name, value] of Object.entries(flatOf(list.filter((one) => !isAnimated(one))))) (isOfPlace(name) ? around : still)[name] = value;
  moving.push(...list.filter(isAnimated));
  return { around, own: moving.length ? [still, ...moving] : still };
}

export const withStyle = (own: any, ...more: any[]): any => (typeof own === 'function' ? (state: any) => [own(state), ...more] : [own, ...more]);

/** Whether an animation of CSS moves the whole element, or changes something that is painted on it. */
function movesAll(animation: any): boolean {
  const frames = Object.values(animation?.cssRules ?? animation ?? {}) as object[];
  return frames.every((frame) => typeof frame === 'object' && Object.keys(frame).every((name) => name === 'opacity' || name.startsWith('animation') || isOfPlace(name)));
}

/** The same for an element that moves: what it does as a whole, and what is painted on it. */
export function splitMoving(style: any): { around: any[]; own: any[] } {
  const [around, own] = [[] as any[], [] as any[]];
  for (const one of listOf(style)) {
    if (isAnimated(one)) {
      const names = Object.keys(one.initial?.value ?? {});
      (names.every((name) => name === 'opacity' || isOfPlace(name)) ? around : own).push(one);
      continue;
    }
    const [whole, painted] = [{} as Record<string, unknown>, {} as Record<string, unknown>];
    const isWhole = movesAll([one.animationName].flat().filter((name) => typeof name === 'object')[0]);
    for (const [name, value] of Object.entries(one)) {
      if (name.startsWith('transition')) whole[name] = painted[name] = value;
      else if (name.startsWith('animation') ? isWhole : name === 'opacity' || isOfPlace(name)) whole[name] = value;
      else painted[name] = value;
    }
    around.push(whole);
    own.push(painted);
  }
  return { around, own };
}
