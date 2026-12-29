import assert from 'node:assert/strict';
import { render, type NativeElement, type RenderOptions, type Screen } from '../../src/native-check/render/index.js';
import type { Diagnostic } from '../../src/types.js';
import { toNative } from '../native-helpers.js';

export interface Moving extends Screen {
  code: string;
  diagnostics: Diagnostic[];
  /** a value of the style of an element, or one of its transforms by its React Native name */
  at: (element: string | { type: string; at?: number }, name: string) => unknown;
}

/** Converts a component whole, looks included, and renders what came out. An element is found by its data-testid. */
export async function moving(source: string, options: RenderOptions = {}, more: Record<string, string> = {}): Promise<Moving> {
  const { files, diagnostics, text } = await toNative({ 'src.tsx': source, ...more }, 'src.tsx', { webViews: false });
  const screen = await render(files, { entry: 'src.tsx', ...options });
  const at = (element: string | { type: string; at?: number }, name: string): unknown => styleOf(screen.get(typeof element === 'string' ? { testID: element } : element))[name];
  return Object.assign(Object.create(screen) as Screen, { code: text('src.tsx'), diagnostics, at });
}

function styleOf(element: NativeElement): Record<string, unknown> {
  const { transform, ...style } = element.style as Record<string, unknown> & { transform?: Record<string, unknown>[] };
  return Object.assign({}, element.props, style, ...(Array.isArray(transform) ? transform : []));
}

export const near = (value: unknown, wanted: number, by: number, what = 'it'): void =>
  assert.ok(typeof value === 'number' && Math.abs(value - wanted) <= by, `${what} is ${String(value)}, which is not within ${by} of ${wanted}`);
