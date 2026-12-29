import assert from 'node:assert/strict';
import test from 'node:test';
import { render } from '../../src/native-check/render/index.js';
import { GL_CONSTANTS } from '../../src/native-check/render/stand-ins/gl-constants.js';
import { recordingGL, type GLCall } from '../../src/native-check/render/stand-ins/gl.js';
import { needsKit } from '../native.js';
import { loadNativeHelper, toNative } from '../native-helpers.js';
import { tempProject } from '../helpers.js';
import { needsPage, WebPage } from './web-page.js';

/** A canvas drawn on with WebGL: the same calls reach the phone's OpenGL as reach the browser's, and each frame is shown once. */

const WAVE = `
import { useEffect, useRef } from 'react';

const VERTEX = 'attribute vec2 at; void main() { gl_Position = vec4(at, 0.0, 1.0); }';
const FRAGMENT = 'precision mediump float; uniform vec2 size; uniform float step; uniform vec3 tint; void main() { gl_FragColor = vec4(tint * fract(gl_FragCoord.x / size.x + step), 1.0); }';

function build(gl: WebGL2RenderingContext): WebGLProgram | null {
  const program = gl.createProgram();
  for (const [kind, code] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

export function Wave({ speed = 1, tint = 0.5 }: { speed?: number; tint?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef(speed);
  useEffect(() => {
    latest.current = speed;
  }, [speed]);
  useEffect(() => {
    const canvas = canvasRef.current;
    const gl = canvas?.getContext('webgl2', { alpha: false, depth: false });
    if (!canvas || !gl) return;
    canvas.width = 200;
    canvas.height = 100;
    const program = build(gl);
    if (!program) return;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    let step = 0;
    let frame = 0;
    const draw = () => {
      step += latest.current;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(program);
      gl.uniform2f(gl.getUniformLocation(program, 'size'), canvas.width, canvas.height);
      gl.uniform1f(gl.getUniformLocation(program, 'step'), step);
      gl.uniform3fv(gl.getUniformLocation(program, 'tint'), [tint, tint, 1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      gl.deleteProgram(program);
      gl.deleteBuffer(buffer);
    };
  }, [tint]);
  return <canvas ref={canvasRef} style={{ width: '100%', height: 240 }} />;
}
`;

/** What shows a frame and what this output adds around the author's calls. */
const OWN = /^(?:bindFramebuffer|bindRenderbuffer|blitFramebuffer|clear|clearColor|colorMask|createFramebuffer|createRenderbuffer|endFrameEXP|framebufferRenderbuffer|renderbufferStorage|viewport)$/;

/** Calls with each thing named by its kind and by when it came, so that two contexts can be compared. */
function named(calls: readonly GLCall[]): string[] {
  const seen = new Map<unknown, string>();
  const count = new Map<string, number>();
  const nameOf = (arg: unknown): unknown => {
    if (typeof arg !== 'object' || arg === null || !('kind' in arg)) return arg;
    const { id, kind, name } = arg as { id: number; kind: string; name?: string };
    if (name) return name;
    if (!seen.has(id)) {
      count.set(kind, (count.get(kind) ?? 0) + 1);
      seen.set(id, `${kind} ${count.get(kind)}`);
    }
    return seen.get(id);
  };
  return calls.filter((c) => !OWN.test(c.name)).map((c) => `${c.name} ${JSON.stringify(c.args.map(nameOf))}`);
}

const glCalls = (screen: { readonly calls: readonly { module: string; name: string; args: unknown[] }[] }): GLCall[] => screen.calls.filter((c) => c.module === 'expo-gl');

test('the calls that reach the phone are those that reach the browser, one frame shown for each turn of drawing', { ...needsKit, ...needsPage }, async () => {
  const { files, diagnostics } = await toNative({ 'wave.tsx': WAVE });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);

  const web: GLCall[] = [];
  const context = recordingGL((call) => void web.push(call));
  const dir = tempProject({ 'wave.tsx': WAVE });
  try {
    const page = await WebPage.open(dir.file('wave.tsx'), 'Wave', { speed: 2 }, (window) => {
      Object.defineProperty(window.HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: () => context });
    });
    await page.advance(100);
    const screen = await render(files, { entry: 'wave.tsx', component: 'Wave', props: { speed: 2 } });
    await screen.advance(100);
    const [browser, phone] = [named(web), named(glCalls(screen))];
    const frames = (calls: readonly string[]): number => calls.filter((c) => c.startsWith('drawArrays')).length;
    assert.ok(frames(browser) >= 4 && frames(phone) >= 4, `${frames(browser)} and ${frames(phone)} frames`);
    const same = Math.min(browser.length, phone.length);
    assert.deepEqual(phone.slice(0, same), browser.slice(0, same));
    assert.ok(phone.includes('uniform1f ["step",4]') && phone.includes('uniform2f ["size",200,100]'), 'the author\'s size and steps');

    const all = glCalls(screen).map((c) => c.name);
    assert.equal(all.filter((n) => n === 'endFrameEXP').length, frames(phone), 'one endFrameEXP for each frame');
    await screen.unmount();
    const last = glCalls(screen).length;
    await screen.advance(200).catch(() => {});
    assert.equal(glCalls(screen).length, last, 'nothing is drawn once the canvas is gone');
    await page.close();
  } finally {
    dir.remove();
  }
});

interface Context {
  gl: WebGL2RenderingContext;
  renew(native: object, view: { width: number; height: number }): void;
  resize(width: number, height: number): void;
  end(): void;
}
type NewContext = new (native: object, canvas: { width: number; height: number }, view: { width: number; height: number }, settings?: WebGLContextAttributes) => Context;

/** The context alone, on an OpenGL that writes down what it is told. */
async function contextOn(canvas: { width: number; height: number }, view: { width: number; height: number }, settings?: WebGLContextAttributes): Promise<{ on: Context; calls: () => string[]; native: (calls: GLCall[]) => object }> {
  const { CanvasGL } = await loadNativeHelper<{ CanvasGL: NewContext }>('canvas-gl-context.ts');
  const all: GLCall[] = [];
  const native = (into: GLCall[]): object => recordingGL((call) => void into.push(call), { phone: true, extensions: ['KHR_parallel_shader_compile', 'EXT_color_buffer_float'] });
  const on = new CanvasGL(native(all), canvas, view, settings);
  return { on, native, calls: () => all.splice(0).map(({ name, args }) => `${name}(${args.map((a) => (typeof a === 'object' && a !== null && 'id' in a ? `#${(a as { id: number }).id}` : Object.entries(GL_NAMES).find(([, v]) => v === a && Number(a) > 255)?.[0] ?? String(a))).join(', ')})`) };
}
const GL_NAMES = Object.fromEntries(['READ_FRAMEBUFFER', 'DRAW_FRAMEBUFFER', 'FRAMEBUFFER', 'COLOR_BUFFER_BIT', 'LINEAR', 'NEAREST', 'RENDERBUFFER', 'RGBA8', 'RGB8', 'SCISSOR_TEST', 'COLOR_ATTACHMENT0'].map((n) => [n, GL_CONSTANTS[n]]));
const turn = (): Promise<void> => new Promise((done) => setImmediate(done));

test('a frame of the author\'s size is copied to a view of another size, and nothing is shown when nothing was drawn', async () => {
  const canvas = { width: 200, height: 100 };
  const { on, calls } = await contextOn(canvas, { width: 780, height: 1688 }, { depth: false });
  const { gl } = on;
  calls();
  gl.clearColor(1, 0, 0, 1);
  gl.useProgram(null);
  await turn();
  assert.deepEqual(calls(), ['clearColor(1, 0, 0, 1)', 'useProgram(null)'], 'setting something draws nothing');

  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.POINTS, 0, 1);
  assert.ok(!calls().includes('endFrameEXP()'), 'not before the turn of drawing is over');
  await turn();
  const shown = calls();
  assert.equal(shown.filter((c) => c === 'endFrameEXP()').length, 1);
  assert.ok(shown.includes('blitFramebuffer(0, 0, 200, 100, 0, 0, 780, 1688, COLOR_BUFFER_BIT, LINEAR)'), shown.join('\n'));
  // the author's framebuffer is bound again for what they do next
  assert.match(shown.at(-1) ?? '', /^bindFramebuffer\(DRAW_FRAMEBUFFER, #\d+\)$/);

  // the size of the drawing follows the canvas, and the view's size changes where the frame goes
  canvas.width = 780;
  canvas.height = 1688;
  gl.drawArrays(gl.POINTS, 0, 1);
  const next = calls();
  assert.ok(next.includes('renderbufferStorage(RENDERBUFFER, RGBA8, 780, 1688)'), next.join('\n'));
  await turn();
  assert.ok(calls().includes('blitFramebuffer(0, 0, 780, 1688, 0, 0, 780, 1688, COLOR_BUFFER_BIT, NEAREST)'));
  on.resize(400, 300);
  assert.ok(calls().includes('blitFramebuffer(0, 0, 780, 1688, 0, 0, 400, 300, COLOR_BUFFER_BIT, LINEAR)'), 'the last frame is shown again in a view of another size');
});

test('a canvas is empty when its next frame begins, unless it was asked to keep what it shows', async () => {
  for (const preserveDrawingBuffer of [false, true]) {
    const { on, calls } = await contextOn({ width: 10, height: 10 }, { width: 10, height: 10 }, { depth: false, preserveDrawingBuffer });
    const { gl } = on;
    gl.enable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 1, 1);
    gl.colorMask(true, false, true, true);
    gl.drawArrays(gl.POINTS, 0, 1);
    await turn();
    calls();
    gl.drawArrays(gl.POINTS, 0, 1);
    const before = calls();
    const emptied = before.indexOf('clear(COLOR_BUFFER_BIT)');
    assert.equal(emptied !== -1 && emptied < before.indexOf('drawArrays(0, 0, 1)'), !preserveDrawingBuffer);
    if (!preserveDrawingBuffer) {
      // what the author had set is set again after it
      assert.ok(before.lastIndexOf('clearColor(0, 0, 1, 1)') > emptied && before.lastIndexOf('colorMask(true, false, true, true)') > emptied && before.lastIndexOf('enable(SCISSOR_TEST)') > emptied, before.join('\n'));
    }
  }
});

test('a canvas without alpha is solid, and one whose colours are not multiplied is multiplied as it is shown', async () => {
  const solid = await contextOn({ width: 4, height: 4 }, { width: 4, height: 4 }, { alpha: false });
  assert.ok(solid.calls().includes('renderbufferStorage(RENDERBUFFER, RGB8, 4, 4)'));
  solid.on.gl.drawArrays(0, 0, 3);
  await turn();
  const shown = solid.calls();
  const blit = shown.findIndex((c) => c.startsWith('blitFramebuffer'));
  assert.deepEqual(shown.slice(blit + 1, blit + 4), ['colorMask(false, false, false, true)', 'clearColor(0, 0, 0, 1)', 'clear(COLOR_BUFFER_BIT)']);

  const plain = await contextOn({ width: 4, height: 4 }, { width: 4, height: 4 }, { premultipliedAlpha: false });
  const program = plain.on.gl.createProgram();
  plain.on.gl.useProgram(program);
  plain.on.gl.drawArrays(0, 0, 3);
  plain.calls();
  await turn();
  const calls = plain.calls();
  const { ZERO = 0, ONE = 1, DST_ALPHA = 0 } = GL_CONSTANTS;
  assert.ok(calls.includes(`blendFuncSeparate(${ZERO}, ${DST_ALPHA}, ${ZERO}, ${ONE})`), calls.join('\n'));
  assert.equal(calls.filter((c) => c.startsWith('drawArrays')).length, 1);
  assert.equal(calls.filter((c) => c.startsWith('useProgram')).at(-1), `useProgram(#${(program as unknown as { id: number }).id})`, 'the author\'s program is in use again');
});

test('what expo-gl throws at gets the answer of a browser that cannot do it', async () => {
  const { on, calls } = await contextOn({ width: 8, height: 6 }, { width: 8, height: 6 }, { stencil: true });
  const { gl } = on;
  // expo-gl gives this one as an object without its name, and code would ask the driver for `undefined`
  assert.equal(gl.getExtension('KHR_parallel_shader_compile'), null);
  assert.equal(gl.getExtension('WEBGL_lose_context'), null);
  assert.deepEqual(gl.getExtension('EXT_color_buffer_float'), {});
  assert.equal(typeof gl.getExtension('OES_vertex_array_object')?.createVertexArrayOES, 'function');
  assert.equal(gl.getParameter(gl.FRAMEBUFFER_BINDING), null);
  const frame = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  assert.equal(gl.getParameter(gl.FRAMEBUFFER_BINDING), frame);
  assert.equal(gl.getUniform({} as WebGLProgram, {} as WebGLUniformLocation), null);
  assert.equal(gl.clientWaitSync(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!, 0, 0), gl.ALREADY_SIGNALED);
  gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.RGBA8, 8, 6);
  assert.ok(calls().includes('renderbufferStorage(RENDERBUFFER, RGBA8, 8, 6)'));
  assert.deepEqual([gl.drawingBufferWidth, gl.drawingBufferHeight, gl.isContextLost()], [8, 6, false]);
  assert.deepEqual(gl.getContextAttributes()?.stencil, true);
  assert.match(String(gl.getParameter(gl.VERSION)), /^WebGL 2\.0/);
  // drawing into a framebuffer of their own shows nothing
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  await turn();
  assert.ok(!calls().includes('endFrameEXP()'));
  on.end();
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  await turn();
  assert.deepEqual(calls(), []);
  assert.equal(gl.isContextLost(), true);
});

test('a texture is filled from pixels as its format has them', async () => {
  const { on } = await contextOn({ width: 1, height: 1 }, { width: 1, height: 1 });
  const seen: unknown[][] = [];
  const native = recordingGL(({ name, args }) => void (name === 'texImage2D' && seen.push(args)), { phone: true });
  on.renew(native, { width: 1, height: 1 });
  const { gl } = on;
  const picture = { width: 2, height: 1, data: new Uint8ClampedArray([200, 100, 50, 128, 10, 20, 30, 255]) } as unknown as ImageData;
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
  assert.deepEqual(seen.pop(), [gl.TEXTURE_2D, 0, gl.RGBA, 2, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, [200, 100, 50, 128, 10, 20, 30, 255]]);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, picture);
  assert.deepEqual(seen.pop()?.at(-1), [200, 100, 50, 10, 20, 30]);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
  // 200 × 128 / 255 is 100.4, 100 × 128 / 255 is 50.2, 50 × 128 / 255 is 25.1
  assert.deepEqual(seen.pop()?.at(-1), [100, 50, 25, 128, 10, 20, 30, 255]);
  // a picture that has not loaded yet leaves the texture as it is
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, { readPixels: () => null } as unknown as ImageData);
  assert.deepEqual(seen, []);
});

test('a uniform that the compiler dropped is not written, whose location expo-gl would take for the first one', async () => {
  const { on, calls } = await contextOn({ width: 4, height: 4 }, { width: 4, height: 4 });
  const { gl } = on;
  const program = gl.createProgram();
  const shader = gl.createShader(gl.FRAGMENT_SHADER)!;
  gl.shaderSource(shader, 'precision mediump float; uniform float time; void main() { gl_FragColor = vec4(time); }');
  gl.attachShader(program, shader);
  const [time, unused] = [gl.getUniformLocation(program, 'time'), gl.getUniformLocation(program, 'unused')];
  assert.equal(unused, null);
  calls();
  gl.uniform1f(time, 42);
  gl.uniform1f(unused, 7);
  gl.uniform2fv(unused, [1, 2]);
  gl.uniform3i(unused, 1, 2, 3);
  gl.uniform4uiv(unused, [1, 2, 3, 4]);
  gl.uniformMatrix4fv(unused, false, new Float32Array(16));
  gl.uniformMatrix2x3fv(unused, false, new Float32Array(6));
  assert.deepEqual(calls().map((c) => c.replace(/#\d+/, 'time')), ['uniform1f(time, 42)']);
  // the stand-in for expo-gl says so where a call does reach it
  const bare = recordingGL(() => {}, { phone: true }) as unknown as WebGL2RenderingContext;
  assert.throws(() => bare.uniform1f(null, 7), /location 0/);
});

test('a page may put its own function in place of a call, as it may in a browser', async () => {
  const { on, calls } = await contextOn({ width: 4, height: 4 }, { width: 4, height: 4 });
  const { gl } = on;
  const program = gl.createProgram();
  const shader = gl.createShader(gl.FRAGMENT_SHADER)!;
  gl.shaderSource(shader, 'precision mediump float; uniform float time; void main() { gl_FragColor = vec4(time); }');
  gl.attachShader(program, shader);
  const time = gl.getUniformLocation(program, 'time');
  // what is already there is not sent again
  let last: number | null = null;
  const send = gl.uniform1f.bind(gl);
  gl.uniform1f = (at, value) => {
    if (value === last) return;
    last = value;
    send(at, value);
  };
  calls();
  for (const value of [1, 1, 2]) gl.uniform1f(time, value);
  assert.deepEqual(calls().map((c) => c.replace(/#\d+/, 'time')), ['uniform1f(time, 1)', 'uniform1f(time, 2)']);
});

test('a context is asked which version it is by what it can do', async () => {
  const { isWebGL2 } = await loadNativeHelper<{ isWebGL2: (gl: unknown) => boolean }>('canvas-gl-context.ts');
  assert.deepEqual([{ texStorage2D() {} }, {}, null].map(isWebGL2), [true, false, false]);
  const out = await toNative({ 'src.ts': "export const second = (gl: WebGLRenderingContext) => typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;\n" });
  assert.match(out.text('src.ts'), /isWebGL2\(gl\)/);
  assert.doesNotMatch(out.text('src.ts'), /WebGL2RenderingContext/);
});
