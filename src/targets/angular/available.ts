/**
 * The packages the Angular target cannot run without. They are optional dependencies: npm leaves them out, without an
 * error, on a Node version Angular does not accept, and Vue and Svelte still work there.
 */
export const ANGULAR_PACKAGES: readonly string[] = ['@angular/compiler-cli', '@angular/core', '@angular/common', '@angular/compiler'];

/**
 * The Angular packages that do not resolve from this package: none when the Angular target can run. Resolution only,
 * nothing is loaded. `resolveSpecifier` is the resolver (Node's own by default; a test passes one that fails).
 */
export function missingAngularPackages(resolveSpecifier: (specifier: string) => string = (specifier) => import.meta.resolve(specifier)): string[] {
  return ANGULAR_PACKAGES.filter((name) => {
    try {
      resolveSpecifier(name);
      return false;
    } catch {
      // not installed (ERR_MODULE_NOT_FOUND): this package is one of the missing ones
      return true;
    }
  });
}

/** Why Angular was left out of a run that named no targets, in words a first-time reader can act on. */
export function angularLeftOutReason(missing: readonly string[]): string {
  return `not run: the optional Angular packages are not installed here (${missing.join(', ')}). npm leaves them out on a Node version Angular does not accept. Install them, or name the target (--target angular) to see the full message.`;
}
