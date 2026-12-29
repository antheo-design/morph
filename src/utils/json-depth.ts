/**
 * How deep the brackets of a JSON text go, counted outside its strings and without parsing it. `JSON.parse` takes any depth, and
 * what goes through the value afterwards, `JSON.stringify` first of all, may run out of stack on it.
 */
export function depthOfJson(text: string): number {
  let depth = 0;
  let deepest = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (quoted) {
      if (c === 92) i++;
      else if (c === 34) quoted = false;
    } else if (c === 34) quoted = true;
    else if (c === 91 || c === 123) deepest = Math.max(deepest, ++depth);
    else if (c === 93 || c === 125) depth--;
  }
  return deepest;
}

/** A message from another window or device: a JSON object that is nested no deeper than any of ours. Null for anything else. */
export function readMessage(text: string): Readonly<Record<string, unknown>> | null {
  if (depthOfJson(text) > MOST_LEVELS) return null;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
/** A message with a component's state in it has eight or so. */
const MOST_LEVELS = 64;
