/**
 * `crypto.randomUUID` for ids. The engine of a phone has no `crypto`; these come from Math.random, so they are fit to
 * tell things apart and not to keep a secret.
 */
export function randomUUID(): `${string}-${string}-${string}-${string}-${string}` {
  const hex = (length: number): string => Array.from({ length }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${((Math.floor(Math.random() * 4) + 8).toString(16))}${hex(3)}-${hex(12)}`;
}
