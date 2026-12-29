/**
 * node:url and node:os for the browser build. Nothing on the compile path needs them for real; they are here so a
 * module that imports them at the top still loads.
 */

export function fileURLToPath(url: string | URL): string {
  const text = typeof url === 'string' ? url : url.href;
  return decodeURIComponent(text.replace(/^file:\/\//, '')) || '/';
}

export function pathToFileURL(p: string): URL {
  return new URL(`file://${p.startsWith('/') ? '' : '/'}${p}`);
}

/** Nobody lives in a page: the folder no project is in. */
export function homedir(): string {
  return '/home';
}

export function tmpdir(): string {
  return '/tmp';
}

export function platform(): string {
  return 'browser';
}

export const EOL = '\n';

export default { fileURLToPath, pathToFileURL, homedir, tmpdir, platform, EOL };
