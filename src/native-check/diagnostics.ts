import type { Diagnostic, EmittedFile } from '../types.js';
import { errorMessage } from '../utils/errors.js';
import type { NativeFinding } from './finding.js';
import { checkNative } from './index.js';

/** A finding as every other target's compiler and type errors read: `Card.tsx: line 12: …`, lines of the output. */
export function nativeDiagnostic(finding: NativeFinding): Diagnostic {
  const { code, severity, path, line, message } = finding;
  return { code, severity, message: `${path}: ${line === null ? '' : `line ${line}: `}${message}`, file: path, target: 'react-native' };
}

/** What only matters where it runs. */
const THROWS = new Set(['rn-phone-name', 'rn-scope']);

/**
 * The React Native step of a conversion: what the checks found, as diagnostics. An error means a phone would crash or
 * show a wrong value, and refuses the output. A type error is a warning, as it is for Vue and Svelte, and so is not
 * having checked the types at all: neither is ever called clean. What would throw in a function that nothing in the
 * conversion calls (`isUncalled`) is told, and refuses nothing.
 */
export function validateNative(files: readonly EmittedFile[], project: { root: string } | null, typecheck: boolean, isUncalled: (file: string, line: number) => boolean = () => false): Diagnostic[] {
  const component = [...files].reverse().find((f) => f.kind !== 'web' && /\.tsx?$/.test(f.path));
  if (!component) return [];
  try {
    const { findings, untyped } = checkNative(files, { project, types: typecheck });
    const found = findings.map((finding) => nativeDiagnostic(isUncalled(finding.path, finding.line ?? 0) && THROWS.has(finding.code) ? { ...finding, severity: 'info', message: `${finding.message} Nothing that was converted uses it.` } : finding));
    if (untyped) found.push(nativeDiagnostic({ check: 'types', code: 'rn-not-type-checked', severity: 'warning', path: component.path, line: null, message: `The React Native output was not type checked: ${untyped}` }));
    return found;
  } catch (error) {
    // output nobody checked is refused, never passed on as good
    return [{ code: 'validation-failed', severity: 'error', message: `The checks of the React Native output stopped: ${errorMessage(error)}`, file: component.path, target: 'react-native' }];
  }
}
