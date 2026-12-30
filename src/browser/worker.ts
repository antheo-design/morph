/**
 * The Web Worker entry of the browser build (scripts/build-browser.mjs bundles it to one classic-worker script).
 * One message in, one out: the sources are compiled with convertSource and the outcome is posted back. Requests are
 * handled one at a time, in order. Nothing the sources contain is ever executed.
 *
 *   in:  { type: 'convert', id, files: { 'src/x.tsx': '…' }, entry: 'src/x.tsx', targets: ['vue', 'svelte'] }
 *        optionally `prove: true` (compare each result with the source), `morph` (the .morph file the sources were opened
 *        from), and `extractUi: true` (the CLI's --extract-ui) with `typesUrl`: a blob: URL of the type checker script
 *        (morph-types.<hash>.js) that extract-UI needs; it is loaded into the worker once, the first time
 *        { type: 'open', id, text }: the files of a .morph file
 *        { type: 'save', id, files, entry }: a component as a .morph file
 *   out: { type: 'ready' } once loaded, then { type: 'result', id, outcome } for each request
 */
import { convertSource, openSource, saveSource, type AnyTarget, type ConvertOutcome, type OpenOutcome, type SaveOutcome } from '../browser.js';
import { errorMessage } from '../utils/errors.js';

interface ConvertRequest {
  type: 'convert';
  id: number;
  files: Record<string, string>;
  entry: string;
  targets: AnyTarget[];
  prove?: boolean;
  morph?: string;
  extractUi?: boolean;
  typesUrl?: string;
}
interface OpenRequest {
  type: 'open';
  id: number;
  text: string;
}
interface SaveRequest {
  type: 'save';
  id: number;
  files: Record<string, string>;
  entry: string;
}
type Request = ConvertRequest | OpenRequest | SaveRequest;

interface WorkerScope {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

function isWorkerScope(value: unknown): value is WorkerScope {
  return typeof value === 'object' && value !== null && 'postMessage' in value && typeof value.postMessage === 'function' && 'addEventListener' in value && typeof value.addEventListener === 'function';
}

if (!isWorkerScope(globalThis)) throw new Error('the morph browser worker must run inside a Web Worker');
const scope: WorkerScope = globalThis;
const TARGETS = new Set<AnyTarget>(['react', 'vue', 'svelte', 'angular', 'react-native']);

const isSources = (d: Partial<SaveRequest>): boolean => typeof d.entry === 'string' && !!d.files && typeof d.files === 'object' && Object.values(d.files).every((v) => typeof v === 'string');

function isRequest(data: unknown): data is Request {
  if (!data || typeof data !== 'object' || !('type' in data) || !('id' in data) || typeof data.id !== 'number') return false;
  if (data.type === 'open') return 'text' in data && typeof data.text === 'string';
  if (data.type === 'save') return isSources(data as Partial<SaveRequest>);
  const d = data as Partial<ConvertRequest>;
  return (
    d.type === 'convert' &&
    isSources(d as Partial<SaveRequest>) &&
    Array.isArray(d.targets) &&
    d.targets.every((t) => TARGETS.has(t)) &&
    (d.prove === undefined || typeof d.prove === 'boolean') &&
    (d.morph === undefined || typeof d.morph === 'string') &&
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

async function answer(data: Request): Promise<ConvertOutcome | OpenOutcome | SaveOutcome> {
  if (data.type === 'open') return openSource(data.text);
  if (data.type === 'save') return saveSource(data.files, data.entry);
  if (data.extractUi && data.typesUrl) loadTypes(data.typesUrl);
  return convertSource(data.files, data.entry, data.targets, { extractUi: data.extractUi === true, prove: data.prove === true, ...(data.morph === undefined ? {} : { morph: data.morph }) });
}

let queue: Promise<void> = Promise.resolve();

scope.addEventListener('message', (event) => {
  const data = event.data;
  if (!isRequest(data)) return;
  queue = queue.then(async () => {
    const outcome = await answer(data);
    try {
      scope.postMessage({ type: 'result', id: data.id, outcome });
    } catch (error) {
      // a result that cannot be sent is this request's failure, never the end of the ones after it
      const failed: ConvertOutcome = { ok: false, error: { code: 'result-not-sent', message: `The result could not be sent to the page: ${errorMessage(error)}` }, ms: 0 };
      scope.postMessage({ type: 'result', id: data.id, outcome: failed });
    }
  });
  // whatever still went wrong, the next request starts from a queue that works
  queue = queue.catch((error: unknown) => console.error('morph: a request was not answered', error));
});

scope.postMessage({ type: 'ready' });
