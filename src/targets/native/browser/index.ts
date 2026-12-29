import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../../analyzer/parse.js';
import type { NativePass } from '../plan.js';
import { convertBoxes, findBoxes } from './boxes.js';
import { dragsOf, placeDrags } from './drags.js';
import { BrowserFile } from './file.js';
import { ABSENT, convertEnv, convertGlobal, convertGuard, convertVersion } from './globals.js';
import { mayMeanEscape } from './key-meaning.js';
import { mayHearEscape } from './keys.js';
import { convertListener, isConditional, listenerOf, PRESSES, type FileListening, type Listening } from './listeners.js';
import { unrollListeners } from './listener-lists.js';
import { browserName, isValueUse } from './names.js';
import { findOutside, placeLayers } from './outside.js';
import { convertPortals } from './portal.js';
import { findReads, gate } from './storage.js';
import { convertTypes } from './types.js';

/** What a phone never has, by which code that asks for it first is known to do without. */
const LACKED = new RegExp(String.raw`\b(?:${[...ABSENT].join('|')})\b`);
/** Files that name nothing of a browser are left as they are. */
const ANY = /\b(?:WebGL2RenderingContext|window|document|navigator|localStorage|sessionStorage|matchMedia|innerWidth|innerHeight|process\.env|createPortal|flushSync|Audio|AudioContext|CSS|HTMLAudioElement|ResizeObserver|IntersectionObserver|speechSynthesis|SpeechSynthesisUtterance|crypto|location|history|confirm|prompt|alert|addEventListener|removeEventListener|devicePixelRatio|scrollY|scrollTo|scrollX|Blob|getComputedStyle|fetch|PluralRules|RelativeTimeFormat|ListFormat|KeyboardEvent|MouseEvent|PointerEvent|TouchEvent|DragEvent|Event|FormDataEntryValue)\b/;

/** Browser calls as native ones: measuring, observers, listeners, clipboard, storage, window size, document. */
export const browserPass: NativePass = {
  name: 'browser',
  analyse(ctx) {
    dragsOf(ctx);
    findReads(ctx);
    findOutside(ctx);
    findBoxes(ctx);
  },
  apply(ctx) {
    const file = new BrowserFile(ctx);
    convertBoxes(file);
    placeLayers(file);
    if (ANY.test(ctx.code) || LACKED.test(ctx.code)) {
      traverse(ctx.ast, { 'BinaryExpression'(path: NodePath) {
        if (!convertVersion(file, path)) convertGuard(path);
      } });
      convertListeners(file);
      placeDrags(file);
      convertPortals(file);
      traverse(ctx.ast, {
        'Identifier|MemberExpression|OptionalMemberExpression'(path: NodePath) {
          if (path.isIdentifier() && !isValueUse(path)) return;
          if (!path.isExpression()) return;
          const name = browserName(path, path.node);
          if (name !== null && (convertEnv(file, path, name) || (name !== 'window' && convertGlobal(file, path, name)))) path.skip();
        },
      });
      convertTypes(file);
    }
    gate(file);
  },
};

const isKey = ({ type }: Listening): boolean => /^key/.test(type ?? '');

/** Whether the back button may be what a key listener waits for. */
const meansEscape = ({ path }: Listening): boolean => mayMeanEscape((path as NodePath<t.CallExpression>).get('arguments.1') as NodePath);

function convertListeners(file: BrowserFile): void {
  if (/\baddEventListener\b/.test(file.ctx.code)) unrollListeners(file.ctx.ast);
  const all: Listening[] = [];
  traverse(file.ctx.ast, {
    'CallExpression|OptionalCallExpression'(path: NodePath) {
      const listening = listenerOf(path);
      if (listening) all.push(listening);
    },
  });
  if (!all.length) return;
  const added = all.filter((l) => l.method === 'addEventListener');
  // keys the app sends itself are heard by all of them
  const isSent = all.some((l) => l.method === 'dispatchEvent' && isKey(l));
  const isDeaf = (l: Listening): boolean => !isSent && l.method !== 'dispatchEvent' && isKey(l) && !meansEscape(l);
  const keys = added.filter((l) => isKey(l) && !isDeaf(l));
  const around: FileListening = {
    presses: added.some((l) => PRESSES.test(l.type ?? '')),
    escape: /['"](?:Escape|Esc)['"]|(?:keyCode|which)\s*[!=]==?\s*27\b/.test(file.ctx.code) || keys.some(mayHearEscape),
    keysTake: keys.length > 0 && keys.every((l) => isConditional(l.path as NodePath<t.Node>)),
    drags: added.some((l) => /^(?:pointerup|mouseup|touchend)$/.test(l.type ?? '')) && added.some((l) => /move$/.test(l.type ?? '')),
  };
  for (const listening of all) convertListener(file, listening, isDeaf(listening) ? { ...around, escape: false } : around);
}
