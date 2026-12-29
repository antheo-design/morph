import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../../analyzer/parse.js';
import type { CapabilityId } from '../machine/capabilities.js';
import { dragsOf } from './drags.js';
import { isBehaviour } from '../libraries/ui-sdk.js';
import type { BrowserFile } from './file.js';

/** The browser's global types of events and observers, as the types of what is given on a phone. */
const TYPES: Readonly<Record<string, CapabilityId>> = {
  Event: 'type.event',
  KeyboardEvent: 'type.key',
  MouseEvent: 'type.pointer',
  PointerEvent: 'type.pointer',
  TouchEvent: 'type.pointer',
  DragEvent: 'type.drag',
  MediaQueryListEvent: 'type.media-event',
  MediaQueryList: 'type.media-list',
  ResizeObserver: 'observe.resize',
  ResizeObserverEntry: 'type.resize-entry',
  IntersectionObserver: 'observe.intersection',
  IntersectionObserverEntry: 'type.intersection-entry',
  SpeechSynthesisUtterance: 'speech.utterance',
  HTMLAudioElement: 'audio',
  FormDataEntryValue: 'type.form-entry',
};

/** Classes no phone has, which nothing takes the place of. */
const NEVER_MADE = /^(?:Worker|SharedWorker|ImageBitmap|(?:Dec|C)ompressionStream|EventSource|WebTransport|RTCPeerConnection)$/;

/** The browser's own objects whose types a phone does not have, with what has that type there. */
const OBJECTS: Readonly<Record<string, string>> = { Window: 'globalThis', Navigator: 'navigator' };

/** `Window & { showPicker?: … }`: what is asked for is in the rest. */
function withoutObject(path: NodePath<t.TSTypeReference>, value: string): void {
  const { parentPath: around } = path;
  if (!around.isTSIntersectionType()) return void path.replaceWith(t.tsTypeQuery(t.identifier(value)));
  const [only, ...more] = around.node.types.filter((one) => one !== path.node);
  if (!only) return;
  if (more.length) around.node.types = [only, ...more];
  else around.replaceWith(only);
}

/** A name of the file or an import of the same spelling is the author's, and stays. */
export function convertTypes(file: BrowserFile): void {
  const own = new Set<string>();
  /** interfaces of the file that said they are a Window with more in it: only what is more is left of them */
  const more = new Set<string>();
  t.traverseFast(file.ctx.ast, (node) => {
    if ((t.isTSTypeAliasDeclaration(node) || t.isTSInterfaceDeclaration(node)) && node.id) own.add(node.id.name);
  });
  t.traverseFast(file.ctx.ast, (node) => {
    if (!t.isTSInterfaceDeclaration(node)) return;
    const kept = node.extends?.filter(({ expression }) => !(t.isIdentifier(expression) && Object.hasOwn(OBJECTS, expression.name) && !own.has(expression.name)));
    if (!kept || kept.length === node.extends?.length) return;
    node.extends = kept.length ? kept : null;
    more.add(node.id.name);
  });
  traverse(file.ctx.ast, {
    // `navigator as Navigator & { deviceMemory?: number }`: a phone's has so little that TypeScript sees nothing in common
    TSAsExpression(path) {
      const { expression, typeAnnotation } = path.node;
      if (!t.isIdentifier(expression) || !/^(?:window|navigator)$/.test(expression.name) || path.scope.hasBinding(expression.name, true)) return;
      if (t.isTSIntersectionType(typeAnnotation) || (t.isTSTypeReference(typeAnnotation) && t.isIdentifier(typeAnnotation.typeName) && more.has(typeAnnotation.typeName.name))) path.node.expression = t.tsAsExpression(expression, t.tsUnknownKeyword());
    },
    TSTypeReference(path) {
      const { typeName: written } = path.node;
      // what is never made on a phone can still be named by a variable that stays empty: `let worker: Worker | null`
      if (t.isIdentifier(written) && NEVER_MADE.test(written.name) && !own.has(written.name) && !path.scope.hasBinding(written.name, true) && !isBehaviour(file.ctx, path)) return void path.replaceWith(t.tsAnyKeyword());
      if (t.isIdentifier(written) && Object.hasOwn(OBJECTS, written.name) && !own.has(written.name) && !path.scope.hasBinding(written.name, true)) return withoutObject(path, OBJECTS[written.name] ?? 'globalThis');
      // a file that has React's KeyboardEvent by that name says globalThis.KeyboardEvent for the browser's
      const isGlobal = t.isTSQualifiedName(written) && t.isIdentifier(written.left, { name: 'globalThis' });
      const typeName = isGlobal ? written.right : written;
      if (!t.isIdentifier(typeName) || !Object.hasOwn(TYPES, typeName.name) || (!isGlobal && (own.has(typeName.name) || path.scope.hasBinding(typeName.name, true)))) return;
      const id = TYPES[typeName.name];
      if (!id || isBehaviour(file.ctx, path)) return;
      // what follows a drag is told by an element, with the event of an element
      const isDrag = id === 'type.pointer' && dragsOf(file.ctx).elements.length > 0;
      const name = isDrag ? file.ctx.helper('element-pointer', typeName.name === 'TouchEvent' ? 'TouchEvent' : 'PointerEvent', { type: true }) : file.use(id, { type: true });
      path.node.typeName = t.identifier(name);
      path.node.typeParameters = null;
    },
  });
}
