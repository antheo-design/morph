import { randomUUID } from './browser-random';

/** `uuid`. The engine of a phone has no `crypto`, so the ids come from Math.random: they tell things apart and keep no secret. */

export const NIL = '00000000-0000-0000-0000-000000000000';
export const MAX = 'ffffffff-ffff-ffff-ffff-ffffffffffff';

export const v4 = (): string => randomUUID();

/** An id that sorts by when it was made. */
export function v7(): string {
  const time = Date.now().toString(16).padStart(12, '0');
  return `${time.slice(0, 8)}-${time.slice(8)}-7${randomUUID().slice(15)}`;
}

export function validate(id: unknown): boolean {
  return typeof id === 'string' && (id === NIL || id === MAX || /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id));
}
