import { render, RenderError, type RenderOptions, type Screen } from '../src/native-check/render/index.js';
import type { EmittedFile } from '../src/types.js';
import { checkNative, nativeTypesRoot, type NativeCheckName, type NativeFinding } from '../src/native-check/index.js';

/** The folder with React Native and Expo in its node_modules (MORPH_NATIVE_KIT), or null on a machine without one. */
export const KIT = nativeTypesRoot(null);

/** For a test that asks the real packages: left out, and named, where they are not installed. */
export const needsKit = KIT ? {} : { skip: 'needs React Native: set MORPH_NATIVE_KIT to a folder that has it in node_modules' };

/** What the checks say about one file (`App.tsx`) and the files beside it. Types are off unless asked for. */
export function findings(code: string, options: { types?: boolean; beside?: Record<string, string> } = {}): NativeFinding[] {
  const files = { ...options.beside, 'App.tsx': code };
  return checkNative(Object.entries(files).map(([path, contents]) => ({ path, contents, kind: 'component' as const })), { types: options.types ?? false }).findings;
}

/** The findings of one check, as `severity line: message`, for a readable failure. */
export function said(check: NativeCheckName, code: string, options: Parameters<typeof findings>[1] = {}): string[] {
  return findings(code, options)
    .filter((f) => f.check === check)
    .map((f) => `${f.severity} ${f.line}: ${f.message}`);
}

const HEAD = "import { Component, useCallback, useContext, useEffect, useId, useMemo, useReducer, useRef, useState, createContext } from 'react';\n";

/**
 * Renders `code`, a whole component with its own imports of native packages, in the render check. What React exports is
 * imported for it, on the first line; so the code starts on line 2.
 */
export const screenOf = (code: string, options: RenderOptions = {}, others: readonly EmittedFile[] = []): Promise<Screen> => render([...others, { path: 'components/box.tsx', contents: HEAD + code, kind: 'component' }], options);

/** The fault that stops a component, at its first render or in what `then` does with it: `text components/box.tsx:3: …`. */
export async function faultOf(code: string, then: (screen: Screen) => Promise<unknown> = async () => {}, options: RenderOptions = {}): Promise<string> {
  try {
    await then(await screenOf(code, options));
  } catch (error) {
    if (error instanceof RenderError) return `${error.fault} ${error.at}: ${error.message.split('\n')[0]}`;
    throw error;
  }
  return 'no fault';
}
