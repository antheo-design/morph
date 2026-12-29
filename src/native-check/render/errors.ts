/**
 * What kind of fault stopped a render:
 *
 *   load       a file that does not parse, an import that leads nowhere, or an error while a module runs
 *   text       text outside Text
 *   element    an element a phone does not have there: a web tag, a View inside a Skia canvas
 *   prop       a prop or a style value of a kind React Native does not take
 *   hook       a hook called where React does not allow it
 *   thread     React state set from a worklet, which runs on the UI thread and crashes on a phone
 *   thrown     any other error the component threw while it rendered, or in a handler, an effect or a timer
 *   stand-in   the render check has no stand-in for what the code asked for: a gap of the check, not of the code
 *   query      the test asked for an element that is not there
 */
export type RenderFault = 'load' | 'text' | 'element' | 'prop' | 'hook' | 'thread' | 'thrown' | 'stand-in' | 'query';

/** Why a render or an action stopped. */
export class RenderError extends Error {
  readonly fault: RenderFault;
  /** the emitted file and line it happened at (`components/card.tsx:12`), when a stack names one */
  at: string | null;
  /** the components of the output around it, innermost first */
  components: string[];
  /** what was being done on the screen (`press "Save"`), when `touchAll` did it; null for a fault of the first render */
  during: string | null = null;

  constructor(fault: RenderFault, message: string, at: string | null = null, components: string[] = []) {
    super(message);
    this.name = 'RenderError';
    this.fault = fault;
    this.at = at;
    this.components = components;
  }
}

/** Anything thrown has a message, but an error made in another realm is no `instanceof Error` here. */
export function messageOfThrown(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error) return String(error.message);
  return String(error);
}

export function stackOfThrown(error: unknown): string {
  return typeof error === 'object' && error !== null && 'stack' in error ? String(error.stack) : '';
}
