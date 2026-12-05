import * as t from '@babel/types';
import { escapeAttr } from '../shared/markup.js';

/** Framer Motion names whose motion-v counterpart is spelled differently. */
export const MOTION_RENAME: Record<string, string> = {
  whileTap: 'whilePress',
  onTap: 'onPress',
  onTapStart: 'onPressStart',
  onTapCancel: 'onPressCancel',
};

/** motion-v accepts every other Framer element prop under the same name. */
export const MOTION_UNSUPPORTED = new Set(['transformTemplate', 'onUpdate']);

/**
 * Framer Motion element props as motion-v attributes on `<motion.tag>`: animation objects bind (`:animate`), variant
 * labels stay static strings, booleans are bare attributes and handlers become `@event` listeners.
 */
export function vueMotionAttrs(
  motion: Record<string, t.Expression>,
  expr: (e: t.Expression) => string,
  handler: (e: t.Expression, event: string) => string,
  // M2: warnings take a line; `line` is the element's first line, for a bare prop that carries no location
  warn: (message: string, line?: number) => void,
  /** the element's first line, for a bare prop that carries no location */
  line?: number,
): string[] {
  const out: string[] = [];
  // M2: motion-v plays `layout` its own way: measured against React (tests/visual/layout-drag.test.ts), its path
  // differs while it moves (it matches React at rest, and for `layoutId`); `drag` comes from v-motion-drag (emit.ts)
  if (motion.layout && !t.isBooleanLiteral(motion.layout, { value: false })) {
    warn('motion-v animates `layout` along another path than React while it moves (measured: a switch knob with a spring transition 67% at the click, a growing card 93% 32 ms in); it matches React at rest.', motion.layout.loc?.start.line ?? line);
  }
  for (const [rawName, value] of Object.entries(motion)) {
    if (MOTION_UNSUPPORTED.has(rawName)) {
      warn(`motion-v has no ${rawName}; it is dropped.`);
      continue;
    }
    const name = MOTION_RENAME[rawName] ?? rawName;
    if (/^on[A-Z]/.test(name)) {
      const event = name.slice(2).replace(/[A-Z]/g, (c, i: number) => (i === 0 ? c.toLowerCase() : `-${c.toLowerCase()}`));
      out.push(`@${event}="${escapeAttr(handler(value, event))}"`);
      continue;
    }
    if (t.isBooleanLiteral(value) && value.value) out.push(name);
    else if (t.isStringLiteral(value)) out.push(`${name}="${escapeAttr(value.value)}"`);
    else out.push(`:${name}="${escapeAttr(expr(value))}"`);
  }
  return out;
}
