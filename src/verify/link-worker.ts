/**
 * The Angular linker, on its own thread. Linking a large Angular library (`@lucide/angular` is one 10 MB file) keeps a
 * thread busy for tens of seconds; on the main thread that would also stop the sandbox's file server and every page
 * clock of a verify run that shares the process (see angularLinkerPlugin in bundle.ts). Here it blocks nothing else.
 *
 * Message in: `{ id, path, source }`. Message out: `{ id, code }`, or `{ id, error, missing }` (`missing` when Babel or
 * the Angular linker is not installed).
 */
import { parentPort } from 'node:worker_threads';

interface LinkRequest {
  id: number;
  path: string;
  source: string;
}

type Tools = { babel: typeof import('@babel/core'); linker: typeof import('@angular/compiler-cli/linker/babel').default };
let tools: Promise<Tools> | null = null;

/** Thrown when Babel or the linker cannot be loaded: the main thread then says which optional dependencies to add. */
class MissingTooling extends Error {}

async function link(request: LinkRequest): Promise<string> {
  tools ??= Promise.all([import('@babel/core'), import('@angular/compiler-cli/linker/babel')]).then(
    ([babel, linker]) => ({ babel, linker: linker.default }),
    (error: unknown) => {
      throw new MissingTooling(error instanceof Error ? error.message : String(error));
    },
  );
  const { babel, linker } = await tools;
  const out = await babel.transformAsync(request.source, { filename: request.path, plugins: [linker], compact: false, babelrc: false, configFile: false, sourceMaps: false });
  return out?.code ?? request.source;
}

const port = parentPort;
if (port) {
  port.on('message', (request: LinkRequest) => {
    link(request).then(
      (code) => port.postMessage({ id: request.id, code }),
      (error: unknown) => port.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error), missing: error instanceof MissingTooling }),
    );
  });
}
