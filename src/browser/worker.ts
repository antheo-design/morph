/**
 * The Web Worker entry of the browser build (scripts/build-browser.mjs bundles it to one classic-worker script).
 * One message in, one out: the sources are compiled with convertSource and the outcome is posted back. Requests are
 * handled one at a time, in order. Nothing the sources contain is ever executed.
 *
 *   in:  { type: 'convert', id, files: { 'src/x.tsx': '…' }, entry: 'src/x.tsx', targets: ['vue', 'svelte'] }
 *        optionally `extractUi: true` (the CLI's --extract-ui) and, with it, `typesUrl`: a blob: URL of the type checker
 *        script (morph-types.<hash>.js) that extract-UI needs; it is loaded into the worker once, the first time
 *   out: { type: 'ready' } once loaded, then { type: 'result', id, outcome } for each request
 */
import { convertSource, type ConvertOutcome } from '../browser.js';
import type { Target } from '../types.js';
import { errorMessage } from '../utils/errors.js';

interface ConvertRequest {
  type: 'convert';
  id: number;
  files: Record<string, string>;
  entry: string;
  targets: Target[];
  extractUi?: boolean;
  typesUrl?: string;
}

interface WorkerScope {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

function isWorkerScope(value: unknown): value is WorkerScope {
  return typeof value === 'object' && value !== null && 'postMessage' in value && typeof value.postMessage === 'function' && 'addEventListener' in value && typeof value.addEventListener === 'function';
}

if (!isWorkerScope(globalThis)) throw new Error('the morph browser worker must run inside a Web Worker');
const scope: WorkerScope = globalThis;
const TARGETS = new Set<Target>(['vue', 'svelte', 'angular', 'react-native']);

function isRequest(data: unknown): data is ConvertRequest {
  if (!data || typeof data !== 'object') return false;
  const d = data as Partial<ConvertRequest>;
  return (
    d.type === 'convert' &&
    typeof d.id === 'number' &&
    typeof d.entry === 'string' &&
    !!d.files &&
    typeof d.files === 'object' &&
    Object.values(d.files).every((v) => typeof v === 'string') &&
    Array.isArray(d.targets) &&
    d.targets.every((t) => TARGETS.has(t)) &&
    (d.extractUi === undefined || typeof d.extractUi === 'boolean') &&
    (d.typesUrl === undefined || (typeof d.typesUrl === 'string' && d.typesUrl.startsWith('blob:')))
  );
}

let typesLoaded = false;

/** The type checker script, once: a classic script run in this worker. A failure is left for the conversion to report. */
function loadTypes(url: string): void {
  if (typesLoaded) return;
  const importScripts: unknown = Reflect.get(globalThis, 'importScripts');
  if (typeof importScripts !== 'function') return;
  try {
    importScripts(url);
    typesLoaded = true;
  } catch (error) {
    console.error('morph: the type checker did not load', error);
  }
}

let queue: Promise<void> = Promise.resolve();

scope.addEventListener('message', (event) => {
  const data = event.data;
  if (!isRequest(data)) return;
  queue = queue.then(async () => {
    if (data.extractUi && data.typesUrl) loadTypes(data.typesUrl);
    const outcome = await convertSource(data.files, data.entry, data.targets, { extractUi: data.extractUi === true });
    try {
      scope.postMessage({ type: 'result', id: data.id, outcome });
    } catch (error) {
      // a result that cannot be sent is this request's failure, never the end of the ones after it
      const failed: ConvertOutcome = { ok: false, error: { code: 'result-not-sent', message: `The result could not be sent to the page: ${errorMessage(error)}` }, ms: outcome.ms };
      scope.postMessage({ type: 'result', id: data.id, outcome: failed });
    }
  });
  // whatever still went wrong, the next request starts from a queue that works
  queue = queue.catch((error: unknown) => console.error('morph: a request was not answered', error));
});

scope.postMessage({ type: 'ready' });
