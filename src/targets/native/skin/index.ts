import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../../analyzer/parse.js';
import type { NativeContext, NativeConversion, NativePass } from '../plan.js';
import { browserName } from '../browser/names.js';
import { attributeOf, bare, valueOfAttribute, viewOf, type FileView, type SourceElement } from '../elements/file.js';
import { asksForContexts, everyCall, makesCanvas, mayBeWebGL, reachOf, type ContextCall } from './contexts.js';
import { askingRefOf, drawingEffects, leavesOn, type DrawingEffect } from './effects.js';
import { takePaints, writePaints } from './paints.js';

interface Found {
  effects: DrawingEffect[];
  /** functions given as a `ref` that ask their canvas for WebGL */
  refs: t.Node[];
}

const found = new WeakMap<NativeContext, Found>();
/** Conversions whose code asks a canvas for WebGL, or may. */
const withGL = new WeakSet<NativeConversion>();

/**
 * What only a drawing library can paint. A `<canvas>` becomes a view by how the code draws on it, and the effects that draw
 * wait until it is there. What no style of a phone paints of any other element is a layer around it (paints.ts).
 */
export const skinPass: NativePass = {
  name: 'skin',
  analyse(ctx) {
    takePaints(ctx);
    const view = viewOf(ctx);
    const asks = asksForContexts(ctx.conversion);
    for (const element of view.elements) if (element.tag === 'canvas' && ctx.plan(element.node).host?.name === 'CanvasView') decideCanvas(view, element, asks);
    if (!asks) return;
    found.set(ctx, { effects: drawingEffects(view), refs: view.elements.flatMap((element) => askingRefOf(view, element.path)?.node ?? []) });
    // the last file has seen the effects of every other one
    const files = [...ctx.conversion.files.values()];
    if (files.at(-1) !== ctx) return;
    const calls = everyCall(ctx.conversion);
    if (calls.some(mayBeWebGL)) withGL.add(ctx.conversion);
    reportContexts(files.flatMap((file) => found.get(file)?.effects ?? []), calls);
  },
  apply(ctx) {
    writePaints(ctx);
    if (DRAWS.test(ctx.code)) placeMade(ctx);
    const effects = new Map((found.get(ctx)?.effects ?? []).filter((effect) => effect.waits).map((effect) => [effect.node as t.Node, effect]));
    const refs = new Set(found.get(ctx)?.refs);
    if (!effects.size && !refs.size) return;
    traverse(ctx.ast, {
      JSXExpressionContainer({ node }) {
        if (refs.has(node.expression) && t.isExpression(node.expression)) node.expression = t.callExpression(t.identifier(ctx.helper('canvas-effect', 'askingRef')), [node.expression]);
      },
      CallExpression({ node }) {
        const effect = effects.get(node);
        if (!effect) return;
        node.callee = t.identifier(ctx.helper('canvas-effect', effect.layout ? 'useCanvasLayoutEffect' : 'useCanvasEffect'));
        const needs = effect.offScreen.map(({ count, when }) => {
          const need = t.callExpression(t.identifier(ctx.helper('canvas-offscreen-gl', 'offScreenGL')), [t.numericLiteral(count)]);
          return when ? t.logicalExpression('&&', when.set ? t.identifier(when.name) : t.unaryExpression('!', t.identifier(when.name)), need) : need;
        });
        node.arguments.unshift(t.arrayExpression([...effect.canvases.map((name) => t.identifier(name)), ...needs]));
      },
    });
  },
};

/** What code makes with `new` to draw with, by its name in a browser and in a helper. */
const MADE: Readonly<Record<string, readonly [helper: string, name: string]>> = {
  Image: ['browser-image', 'Image'],
  Path2D: ['canvas-path', 'Path2D'],
  ImageData: ['canvas-image-data', 'ImageData'],
  DOMMatrix: ['canvas-matrix', 'DOMMatrix'],
  DOMMatrixReadOnly: ['canvas-matrix', 'DOMMatrix'],
  WebKitCSSMatrix: ['canvas-matrix', 'DOMMatrix'],
  DOMPoint: ['element-geometry', 'DOMPoint'],
  DOMPointReadOnly: ['element-geometry', 'DOMPoint'],
};
const DRAWS = new RegExp(`\\b(?:OffscreenCanvas|createElement|${Object.keys(MADE).join('|')})\\b`);

/** Canvases and pictures that code makes for itself: objects with the same members, on no screen. */
function placeMade(ctx: NativeContext): void {
  const own = ([piece, name]: readonly [string, string]): t.Identifier => t.identifier(ctx.helper(piece, name));
  // the one that can also give WebGL needs a package the other does not
  const canvas = (): t.Identifier => own([withGL.has(ctx.conversion) ? 'canvas-offscreen-gl' : 'canvas-offscreen', 'OffscreenCanvas']);
  traverse(ctx.ast, {
    'CallExpression|NewExpression'(path: NodePath) {
      const { node } = path;
      if (t.isNewExpression(node)) {
        if (makesCanvas(path, node)) node.callee = canvas();
        const name = browserName(path, node.callee);
        const made = name !== null && Object.hasOwn(MADE, name) ? MADE[name] : undefined;
        if (made) node.callee = own(made);
      } else if (t.isCallExpression(node) && makesCanvas(path, node)) path.replaceWith(t.newExpression(canvas(), []));
      else if (t.isCallExpression(node) && browserName(path, node.callee) === 'document.createElement' && t.isStringLiteral(node.arguments[0], { value: 'img' })) path.replaceWith(t.newExpression(own(['browser-image', 'Image']), []));
    },
  });
}

/** The component for a canvas: one that draws in one way where the code asks for one only, else one that finds out when it runs. */
function decideCanvas(view: FileView, element: SourceElement, asks: boolean): void {
  const calls = asks ? callsOn(view, element).filter((call) => !call.detached) : [];
  const gl = calls.some(mayBeWebGL);
  const flat = calls.some((call) => call.kind === '2d' || call.kind === null);
  if (!gl && !flat) return;
  view.ctx.plan(element.node).host = gl
    ? { name: flat ? 'Canvas' : 'WebGLCanvas', from: flat ? 'helper:canvas-any' : 'helper:canvas-webgl', form: 'module' }
    : { name: 'Canvas2D', from: 'helper:canvas-2d', form: 'module' };
}

/** The contexts that may be asked of one canvas: by the component it stands in, or by anyone when its ref comes from outside. */
function callsOn(view: FileView, element: SourceElement): ContextCall[] {
  const ref = attributeOf(element.node, 'ref');
  const held = ref ? bare(valueOfAttribute(ref)) : null;
  const binding = t.isIdentifier(held) ? element.scope.getBinding(held.name) : undefined;
  const component = element.path.findParent((p) => p.isFunction() && (p.parentPath?.isProgram() || p.parentPath?.isExportDeclaration() || p.parentPath?.isVariableDeclarator() || p.parentPath?.isCallExpression() === true)) ?? view.program;
  const own = reachOf(view.ctx.conversion).from(component, view);
  return own.length && binding && binding.kind !== 'param' ? own : [...own, ...everyCall(view.ctx.conversion)];
}

const NOT_HERE: Readonly<Record<string, string>> = {
  webgpu: 'A phone app has no WebGPU without a custom build, so getContext() gives null and this does not show: draw with WebGL2, which is converted.',
  bitmaprenderer: 'A canvas of a phone takes no ImageBitmap to show: draw it on a 2D context with drawImage.',
};

/** Says what cannot be drawn on a phone, at the call that asks for it. */
function reportContexts(effects: readonly DrawingEffect[], calls: readonly ContextCall[]): void {
  for (const call of calls) {
    const { ctx } = call.view;
    const by = effects.filter((effect) => effect.calls.some((one) => one.node === call.node));
    const settings = by.map((effect) => leavesOn(effect.path));
    const when = settings.length && settings.every((s) => s !== null) ? [...new Set(settings.map((s) => (s.set ? s.name : `!${s.name}`)))].join(' and ') : null;
    const say = (lost: string): void => ctx.report('native-canvas', when ? 'warning' : 'error', when ? `${lost} Only what \`${when}\` turns on comes here.` : lost, call.node);
    if (call.kind !== null && Object.hasOwn(NOT_HERE, call.kind)) say(NOT_HERE[call.kind] ?? '');
    else if (call.detached && mayBeWebGL(call)) {
      if (by.length) ctx.report('native-canvas', 'info', 'This canvas is on no screen, and a phone copies what OpenGL draws on it through memory each time another canvas draws it: that is slower than in a browser. Its context is kept until WEBGL_lose_context gives it back.', call.node);
      else ctx.report('native-canvas', 'warning', 'A phone takes a moment to make the WebGL context of a canvas that is on no screen, and no effect here can wait for it: the first getContext() gives null. Ask for it in an effect, or again when the canvas is told `webglcontextrestored`.', call.node);
    }
  }
}
