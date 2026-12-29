import type { Pixels, PixelSource, WebGL2RenderingContext, WebGLContextAttributes, WebGLFramebuffer, WebGLProgram, WebGLRenderbuffer, WebGLTexture, WebGLUniformLocation, WebGLVertexArrayObject } from './canvas-gl-types';

/** What expo-gl gives: the calls of WebGL 2, and one that shows what was drawn. */
export interface ScreenGL extends WebGL2RenderingContext {
  endFrameEXP(): void;
}

/** The canvas a context belongs to: `width` and `height` are the size the author draws at. */
export interface Drawn {
  readonly width: number;
  readonly height: number;
}

type Call = (...args: never[]) => unknown;
type Four<T> = [T, T, T, T];

/** What the author has set and this file changes for a moment between their calls, to put it back. */
interface GLState {
  draw: WebGLFramebuffer | null;
  read: WebGLFramebuffer | null;
  renderbuffer: WebGLRenderbuffer | null;
  program: WebGLProgram | null;
  vertexArray: WebGLVertexArrayObject | null;
  unit: number;
  /** by unit and target */
  textures: Map<string, WebGLTexture | null>;
  on: Set<number>;
  clearColor: Four<number>;
  clearDepth: number;
  clearStencil: number;
  colorMask: Four<boolean>;
  depthMask: boolean;
  stencilMask: [front: number, back: number];
  viewport: Four<number>;
  blend: Four<number>;
  blendEquation: [number, number];
  unpack: Map<number, unknown>;
}

const ALL = 0xffffffff;

function untouched(gl: WebGL2RenderingContext, { width, height }: Drawn): GLState {
  return {
    draw: null, read: null, renderbuffer: null, program: null, vertexArray: null, unit: gl.TEXTURE0, textures: new Map(), on: new Set([gl.DITHER]),
    clearColor: [0, 0, 0, 0], clearDepth: 1, clearStencil: 0, colorMask: [true, true, true, true], depthMask: true, stencilMask: [ALL, ALL],
    viewport: [0, 0, width, height], blend: [gl.ONE, gl.ZERO, gl.ONE, gl.ZERO], blendEquation: [gl.FUNC_ADD, gl.FUNC_ADD], unpack: new Map(),
  };
}

/** Extensions that are only a permission: with one, a format or a filter works. expo-gl gives them as empty objects, or without their names. */
const PERMISSIONS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  EXT_blend_minmax: { MIN_EXT: 0x8007, MAX_EXT: 0x8008 },
  EXT_color_buffer_float: {},
  EXT_color_buffer_half_float: { RGBA16F_EXT: 0x881a, RGB16F_EXT: 0x881b, FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE_EXT: 0x8211, UNSIGNED_NORMALIZED_EXT: 0x8c17 },
  EXT_float_blend: {},
  EXT_frag_depth: {},
  EXT_shader_texture_lod: {},
  EXT_texture_filter_anisotropic: { TEXTURE_MAX_ANISOTROPY_EXT: 0x84fe, MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84ff },
  OES_element_index_uint: {},
  OES_standard_derivatives: { FRAGMENT_SHADER_DERIVATIVE_HINT_OES: 0x8b8b },
  OES_texture_float: {},
  OES_texture_float_linear: {},
  OES_texture_half_float: { HALF_FLOAT_OES: 0x8d61 },
  OES_texture_half_float_linear: {},
};

/** What WebGL 1 needs an extension for and a phone's OpenGL always has. */
const BUILT_IN: Readonly<Record<string, (gl: WebGL2RenderingContext) => object>> = {
  ANGLE_instanced_arrays: (gl) => ({
    VERTEX_ATTRIB_ARRAY_DIVISOR_ANGLE: 0x88fe,
    drawArraysInstancedANGLE: gl.drawArraysInstanced.bind(gl),
    drawElementsInstancedANGLE: gl.drawElementsInstanced.bind(gl),
    vertexAttribDivisorANGLE: gl.vertexAttribDivisor.bind(gl),
  }),
  OES_vertex_array_object: (gl) => ({
    VERTEX_ARRAY_BINDING_OES: 0x85b5,
    createVertexArrayOES: gl.createVertexArray.bind(gl),
    deleteVertexArrayOES: gl.deleteVertexArray.bind(gl),
    isVertexArrayOES: gl.isVertexArray.bind(gl),
    bindVertexArrayOES: gl.bindVertexArray.bind(gl),
  }),
  WEBGL_draw_buffers: (gl) => ({ drawBuffersWEBGL: gl.drawBuffers.bind(gl), ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [[`COLOR_ATTACHMENT${i}_WEBGL`, 0x8ce0 + i], [`DRAW_BUFFER${i}_WEBGL`, 0x8825 + i]]).flat()) }),
};

/** Every call that sets a uniform. */
const UNIFORMS = [...[1, 2, 3, 4].flatMap((n) => ['f', 'i', 'ui', 'fv', 'iv', 'uiv'].map((type) => `uniform${n}${type}`)), ...['2', '3', '4', '2x3', '3x2', '2x4', '4x2', '3x4', '4x3'].map((size) => `uniformMatrix${size}fv`)] as (keyof ScreenGL)[];

const nothing = (): null => null;

/**
 * A canvas's WebGL context on expo-gl. The author draws at the size they gave the canvas and into what they take for the
 * screen; a phone's view has a buffer of its own size, which is shown by a call of its own. So everything they draw to
 * the canvas goes into a framebuffer of their size, and that is copied to the view once their turn of drawing is over.
 * Every other call goes to expo-gl as it is: `gl` is an object in front of its context, not a copy of each call.
 *
 * A canvas on no screen has no `view`: its frames are never shown, and so never emptied for the next one either.
 */
export class CanvasGL {
  /** the context the author gets; it stays the same when the phone has to give the canvas a new one */
  readonly gl: WebGL2RenderingContext;
  private native: ScreenGL;
  /** what `native` was before the canvas left the screen */
  private left: ScreenGL;
  private state: GLState;
  private readonly wants: Required<Pick<WebGLContextAttributes, 'alpha' | 'depth' | 'stencil' | 'premultipliedAlpha' | 'preserveDrawingBuffer'>>;
  private buffer: { frame: WebGLFramebuffer; colour: WebGLRenderbuffer; depth: WebGLRenderbuffer | null; width: number; height: number } | null = null;
  /** multiplies colours by their alpha, for a context that was asked for without */
  private multiplier: { program: WebGLProgram; empty: WebGLVertexArrayObject } | null = null;
  private turn = false;
  private shown = false;
  private gone = false;
  private extensions = new Map<string, object | null>();
  /** another number after each turn in which something was drawn */
  frame = 0;

  constructor(native: ScreenGL, private readonly canvas: Drawn, private view: { width: number; height: number } | null, { alpha = true, depth = true, stencil = false, premultipliedAlpha = true, preserveDrawingBuffer = false }: WebGLContextAttributes = {}, private readonly losing: object | null = null) {
    this.native = this.left = native;
    this.wants = { alpha, depth, stencil, premultipliedAlpha, preserveDrawingBuffer };
    this.state = untouched(native, canvas);
    // a browser lets a page put its own function in place of a call (one that skips what is already set, or counts)
    const own = Object.entries(this.own()).map(([name, is]) => [name, typeof is.value === 'function' ? { ...is, writable: true, configurable: true } : is] as const);
    this.gl = Object.create(native, Object.fromEntries(own)) as WebGL2RenderingContext;
    this.start();
  }

  /** The phone took the context away and gave another: nothing that was made in the old one is there. */
  renew(native: ScreenGL, view: { width: number; height: number } | null): void {
    this.native = native;
    this.gone = false;
    this.view = view;
    this.state = untouched(native, this.canvas);
    this.buffer = null;
    this.multiplier = null;
    this.shown = false;
    this.extensions = new Map();
    Object.setPrototypeOf(this.gl, native);
    this.start();
  }

  /** The view has left the screen: what still calls draws nothing. */
  end(): void {
    if (this.gone) return;
    this.gone = true;
    const { native } = this;
    this.left = native;
    this.native = new Proxy(native, { get: (_, name) => (typeof native[name as keyof ScreenGL] === 'function' ? nothing : native[name as keyof ScreenGL]) });
    Object.setPrototypeOf(this.gl, this.native);
  }

  /** The view is on the screen again: calls reach the context it had, until the phone gives it another. */
  resume(): void {
    if (!this.gone) return;
    this.gone = false;
    this.native = this.left;
    Object.setPrototypeOf(this.gl, this.native);
  }

  /** The view has another size: a phone empties its buffer then, so the last frame is shown again. */
  resize(width: number, height: number): void {
    // a view's side is a whole number of pixels, which a phone rounds in its own way: one more or less is the same view
    if (this.gone || !this.view || (Math.abs(this.view.width - width) <= 1 && Math.abs(this.view.height - height) <= 1)) return;
    this.view = { width, height };
    if (this.shown) this.show();
  }

  /** Shows the frame that was drawn last. */
  show(): void {
    if (this.gone || !this.buffer || !this.view) return;
    const { native: gl, view, state, buffer, wants } = this;
    const { width, height } = buffer;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, buffer.frame);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    if (state.on.has(gl.SCISSOR_TEST)) gl.disable(gl.SCISSOR_TEST);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, view.width, view.height, gl.COLOR_BUFFER_BIT, width === view.width && height === view.height ? gl.NEAREST : gl.LINEAR);
    if (!wants.alpha) {
      // without alpha a canvas is solid, whatever the shader said
      gl.colorMask(false, false, false, true);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.colorMask(...state.colorMask);
      gl.clearColor(...state.clearColor);
    } else if (!wants.premultipliedAlpha) this.multiply(view);
    if (state.on.has(gl.SCISSOR_TEST)) gl.enable(gl.SCISSOR_TEST);
    gl.endFrameEXP();
    this.bindAsSet();
    this.shown = true;
  }

  /** What is drawn, row by row from the top, and how its colours stand to their alpha. OpenGL has its first row at the bottom. */
  pixels(): (Pixels & { alpha: 'solid' | 'multiplied' | 'plain' }) | null {
    if (this.gone) return null;
    this.fit();
    const { native: gl, state, buffer, wants } = this;
    if (!buffer) return null;
    const { width, height } = buffer;
    const read = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, buffer.frame);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, read);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, state.read ?? buffer.frame);
    const data = new Uint8ClampedArray(read.length);
    const line = width * 4;
    for (let row = 0; row < height; row += 1) data.set(read.subarray(row * line, (row + 1) * line), (height - 1 - row) * line);
    return { data, width, height, alpha: !wants.alpha ? 'solid' : wants.premultipliedAlpha ? 'multiplied' : 'plain' };
  }

  /** Sets up a context that is new: the author finds their own framebuffer bound and their own size as the viewport. */
  private start(): void {
    this.fit();
    this.bindAsSet();
    this.native.viewport(...this.state.viewport);
  }

  private bindAsSet(): void {
    const { native: gl, state, buffer } = this;
    const own = buffer?.frame ?? null;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, state.read ?? own);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, state.draw ?? own);
  }

  /** The framebuffer at the size the canvas has now. A canvas of another size is empty, so nothing is copied over. */
  private fit(): void {
    const { native: gl, canvas, wants, state } = this;
    const width = Math.max(1, canvas.width);
    const height = Math.max(1, canvas.height);
    const had = this.buffer;
    if (had && had.width === width && had.height === height) return;
    const frame = had?.frame ?? gl.createFramebuffer();
    const colour = had?.colour ?? gl.createRenderbuffer();
    const depth = had ? had.depth : wants.depth || wants.stencil ? gl.createRenderbuffer() : null;
    gl.bindRenderbuffer(gl.RENDERBUFFER, colour);
    gl.renderbufferStorage(gl.RENDERBUFFER, wants.alpha ? gl.RGBA8 : gl.RGB8, width, height);
    if (depth) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, wants.stencil ? gl.DEPTH24_STENCIL8 : gl.DEPTH_COMPONENT24, width, height);
    }
    gl.bindRenderbuffer(gl.RENDERBUFFER, state.renderbuffer);
    if (!had) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, colour);
      if (depth) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, wants.stencil ? gl.DEPTH_STENCIL_ATTACHMENT : gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    }
    this.buffer = { frame, colour, depth, width, height };
    this.frame += 1;
    this.empty();
    this.shown = false;
  }

  /** Clears everything of the canvas, whatever the author has set, and leaves what they have set as it was. */
  private empty(): void {
    const { native: gl, state, buffer, wants } = this;
    if (!buffer) return;
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, buffer.frame);
    if (state.on.has(gl.SCISSOR_TEST)) gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.clearColor(0, 0, 0, 0);
    let mask = gl.COLOR_BUFFER_BIT;
    if (buffer.depth) {
      gl.depthMask(true);
      gl.clearDepth(1);
      mask |= gl.DEPTH_BUFFER_BIT;
      if (wants.stencil) {
        gl.stencilMask(ALL);
        gl.clearStencil(0);
        mask |= gl.STENCIL_BUFFER_BIT;
      }
    }
    gl.clear(mask);
    if (state.on.has(gl.SCISSOR_TEST)) gl.enable(gl.SCISSOR_TEST);
    gl.colorMask(...state.colorMask);
    gl.clearColor(...state.clearColor);
    if (buffer.depth) {
      gl.depthMask(state.depthMask);
      gl.clearDepth(state.clearDepth);
      if (wants.stencil) {
        gl.stencilMaskSeparate(gl.FRONT, state.stencilMask[0]);
        gl.stencilMaskSeparate(gl.BACK, state.stencilMask[1]);
        gl.clearStencil(state.clearStencil);
      }
    }
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, state.draw ?? buffer.frame);
  }

  /** Before a call that draws on the canvas or reads from it. */
  private begin(draws: boolean): void {
    if (this.gone) return;
    this.fit();
    if (!draws) return;
    this.frame += 1;
    if (this.turn) return;
    this.turn = true;
    // a browser empties a canvas once it has been shown, unless it was asked to keep it
    if (this.shown && !this.wants.preserveDrawingBuffer) this.empty();
    // a phone sets the viewport itself when the size of the view changes
    this.native.viewport(...this.state.viewport);
    // after the author's turn, however many calls it makes
    void Promise.resolve().then(() => {
      this.turn = false;
      this.show();
    });
  }

  /** Multiplies the colours in the view by their alpha, which is how a phone puts a view over what is under it. */
  private multiply(view: { width: number; height: number }): void {
    const { native: gl, state } = this;
    this.multiplier ??= { program: programOf(gl, '#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.0-1.0,0.0,1.0);}', '#version 300 es\nprecision mediump float;out vec4 o;void main(){o=vec4(0.0);}'), empty: gl.createVertexArray() };
    const off = [gl.CULL_FACE, gl.DEPTH_TEST, gl.STENCIL_TEST, gl.RASTERIZER_DISCARD].filter((cap) => state.on.has(cap));
    for (const cap of off) gl.disable(cap);
    if (!state.on.has(gl.BLEND)) gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFuncSeparate(gl.ZERO, gl.DST_ALPHA, gl.ZERO, gl.ONE);
    gl.colorMask(true, true, true, true);
    gl.viewport(0, 0, view.width, view.height);
    gl.useProgram(this.multiplier.program);
    gl.bindVertexArray(this.multiplier.empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(state.vertexArray);
    gl.useProgram(state.program);
    gl.viewport(...state.viewport);
    gl.colorMask(...state.colorMask);
    gl.blendFuncSeparate(...state.blend);
    gl.blendEquationSeparate(...state.blendEquation);
    if (!state.on.has(gl.BLEND)) gl.disable(gl.BLEND);
    for (const cap of off) gl.enable(cap);
  }

  /** The calls that are not expo-gl's own: what must be known here, what goes elsewhere, and what expo-gl throws at. */
  private own(): PropertyDescriptorMap {
    const it = this;
    const set = <Name extends keyof ScreenGL>(name: Name, keep: (...args: Parameters<Extract<ScreenGL[Name], Call>>) => void) => ({
      value: (...args: Parameters<Extract<ScreenGL[Name], Call>>) => {
        keep(...args);
        (it.native[name] as (...args: unknown[]) => void)(...args);
      },
    });
    /** A call that draws into whatever framebuffer is bound. */
    const draws = (name: keyof ScreenGL) => ({
      value: (...args: unknown[]) => {
        if (!it.state.draw) it.begin(true);
        (it.native[name] as (...args: unknown[]) => void)(...args);
      },
    });
    /** A call that reads from whatever framebuffer is bound. */
    const reads = (name: keyof ScreenGL) => ({
      value: (...args: unknown[]) => {
        if (!it.state.read) it.begin(false);
        (it.native[name] as (...args: unknown[]) => void)(...args);
      },
    });
    /** A shader's compiler drops what is not used, and its location is null. expo-gl would write to location 0, which is another uniform's. */
    const uniform = (name: keyof ScreenGL) => ({
      value: (location: WebGLUniformLocation | null, ...args: unknown[]) => {
        if (location) (it.native[name] as (...args: unknown[]) => void)(location, ...args);
      },
    });
    const says = (value: unknown) => ({ value: () => value });
    /** The canvas is a framebuffer here, whose parts have other names than those of a screen. */
    const part = (one: number): number => {
      const { native: gl } = it;
      if (one === gl.BACK || one === gl.COLOR) return gl.COLOR_ATTACHMENT0;
      return one === gl.DEPTH ? gl.DEPTH_ATTACHMENT : one === gl.STENCIL ? gl.STENCIL_ATTACHMENT : one;
    };
    const bound = (target: number): WebGLFramebuffer | null => (target === it.native.READ_FRAMEBUFFER ? it.state.read : it.state.draw);
    return {
      canvas: { value: this.canvas },
      drawingBufferWidth: { get: () => Math.max(1, it.canvas.width) },
      drawingBufferHeight: { get: () => Math.max(1, it.canvas.height) },
      drawingBufferColorSpace: { value: 'srgb', writable: true },
      unpackColorSpace: { value: 'srgb', writable: true },
      isContextLost: { value: () => it.gone },
      getContextAttributes: { value: () => (it.gone ? null : { ...it.wants, antialias: false, desynchronized: false, failIfMajorPerformanceCaveat: false, powerPreference: 'default' }) },
      getSupportedExtensions: { value: () => (it.gone ? null : [...new Set([...Object.keys(BUILT_IN), ...(it.losing ? ['WEBGL_lose_context'] : []), ...(it.native.getSupportedExtensions() ?? []).filter((name) => name in PERMISSIONS)])]) },
      getExtension: { value: (name: string) => it.extension(name) },
      getParameter: { value: (name: number) => (it.gone ? null : it.parameter(name)) },

      bindFramebuffer: {
        value: (target: number, frame: WebGLFramebuffer | null) => {
          const { native: gl, state } = it;
          if (target !== gl.READ_FRAMEBUFFER) state.draw = frame ?? null;
          if (target !== gl.DRAW_FRAMEBUFFER) state.read = frame ?? null;
          gl.bindFramebuffer(target, frame ?? it.buffer?.frame ?? null);
        },
      },
      deleteFramebuffer: {
        value: (frame: WebGLFramebuffer | null) => {
          if (!frame) return;
          const { state } = it;
          if (state.draw === frame) state.draw = null;
          if (state.read === frame) state.read = null;
          it.native.deleteFramebuffer(frame);
          // what was bound and is gone gives way to the canvas
          it.bindAsSet();
        },
      },
      drawBuffers: { value: (buffers: number[]) => void it.native.drawBuffers(it.state.draw ? buffers : buffers.map(part)) },
      readBuffer: { value: (one: number) => void it.native.readBuffer(it.state.read ? one : part(one)) },
      invalidateFramebuffer: { value: (target: number, parts: number[]) => void it.native.invalidateFramebuffer(target, bound(target) ? parts : parts.map(part)) },
      invalidateSubFramebuffer: { value: (target: number, parts: number[], x: number, y: number, width: number, height: number) => void it.native.invalidateSubFramebuffer(target, bound(target) ? parts : parts.map(part), x, y, width, height) },

      ...Object.fromEntries((['clear', 'clearBufferfv', 'clearBufferiv', 'clearBufferuiv', 'clearBufferfi', 'drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements'] as const).map((name) => [name, draws(name)])),
      ...Object.fromEntries((['readPixels', 'copyTexImage2D', 'copyTexSubImage2D', 'copyTexSubImage3D'] as const).map((name) => [name, reads(name)])),
      ...Object.fromEntries(UNIFORMS.map((name) => [name, uniform(name)])),
      blitFramebuffer: {
        value: (...args: Parameters<ScreenGL['blitFramebuffer']>) => {
          if (!it.state.draw || !it.state.read) it.begin(!it.state.draw);
          it.native.blitFramebuffer(...args);
        },
      },

      enable: set('enable', (cap) => void it.state.on.add(cap)),
      disable: set('disable', (cap) => void it.state.on.delete(cap)),
      clearColor: set('clearColor', (...colour) => (it.state.clearColor = colour)),
      clearDepth: set('clearDepth', (depth) => (it.state.clearDepth = depth)),
      clearStencil: set('clearStencil', (stencil) => (it.state.clearStencil = stencil)),
      colorMask: set('colorMask', (...mask) => (it.state.colorMask = mask)),
      depthMask: set('depthMask', (flag) => (it.state.depthMask = flag)),
      stencilMask: set('stencilMask', (mask) => (it.state.stencilMask = [mask, mask])),
      stencilMaskSeparate: set('stencilMaskSeparate', (face, mask) => {
        const [front, back] = it.state.stencilMask;
        it.state.stencilMask = [face === it.native.BACK ? front : mask, face === it.native.FRONT ? back : mask];
      }),
      viewport: set('viewport', (...box) => (it.state.viewport = box)),
      blendFunc: set('blendFunc', (from, to) => (it.state.blend = [from, to, from, to])),
      blendFuncSeparate: set('blendFuncSeparate', (...factors) => (it.state.blend = factors)),
      blendEquation: set('blendEquation', (mode) => (it.state.blendEquation = [mode, mode])),
      blendEquationSeparate: set('blendEquationSeparate', (...modes) => (it.state.blendEquation = modes)),
      useProgram: set('useProgram', (program) => (it.state.program = program)),
      bindVertexArray: set('bindVertexArray', (array) => (it.state.vertexArray = array)),
      bindRenderbuffer: set('bindRenderbuffer', (_, buffer) => (it.state.renderbuffer = buffer)),
      activeTexture: set('activeTexture', (unit) => (it.state.unit = unit)),
      bindTexture: set('bindTexture', (target, texture) => void it.state.textures.set(`${it.state.unit} ${target}`, texture)),
      pixelStorei: {
        value: (name: number, value: unknown) => {
          const { native: gl, state } = it;
          state.unpack.set(name, value);
          // expo-gl keeps these two; it writes a line in the log for every other one
          if (name === gl.UNPACK_FLIP_Y_WEBGL || name === gl.UNPACK_ALIGNMENT) gl.pixelStorei(name, value as number);
        },
      },
      texImage2D: { value: (...args: unknown[]) => it.texture('texImage2D', args) },
      texSubImage2D: { value: (...args: unknown[]) => it.texture('texSubImage2D', args) },

      // what expo-gl has a name for and throws at when it is called
      renderbufferStorageMultisample: { value: (target: number, _samples: number, format: number, width: number, height: number) => void it.native.renderbufferStorage(target, format, width, height) },
      compressedTexImage2D: says(undefined), compressedTexSubImage2D: says(undefined), compressedTexImage3D: says(undefined), compressedTexSubImage3D: says(undefined),
      getActiveUniformBlockParameter: says(null), getFramebufferAttachmentParameter: says(null), getRenderbufferParameter: says(null), getTexParameter: says(null), getUniform: says(null), getVertexAttrib: says(null), getVertexAttribOffset: says(0),
      getBufferSubData: says(undefined),
      // what was asked before is done before anything is read, so a fence is always passed
      fenceSync: { value: () => ({}) }, isSync: { value: (sync: unknown) => !!sync }, deleteSync: says(undefined), waitSync: says(undefined),
      clientWaitSync: { value: () => it.native.ALREADY_SIGNALED }, getSyncParameter: { value: (_: unknown, name: number) => (name === it.native.SYNC_STATUS ? it.native.SIGNALED : null) },
    };
  }

  private extension(asked: string): object | null {
    // a browser gives this one also for a context that is lost, to get it back with
    if (this.losing && asked.toLowerCase() === 'webgl_lose_context') return this.losing;
    if (this.gone) return null;
    const known = [...Object.keys(BUILT_IN), ...Object.keys(PERMISSIONS)].find((name) => name.toLowerCase() === asked.toLowerCase());
    if (!known) return null;
    let found = this.extensions.get(known);
    if (found === undefined) {
      const given = BUILT_IN[known]?.(this.gl) ?? (this.native.getExtension(known) ? { ...PERMISSIONS[known] } : null);
      this.extensions.set(known, (found = given));
    }
    return found;
  }

  /** expo-gl throws when it is asked what is bound, so that is answered from here. */
  private parameter(name: number): unknown {
    const { native: gl, state } = this;
    switch (name) {
      case gl.DRAW_FRAMEBUFFER_BINDING: return state.draw;
      case gl.READ_FRAMEBUFFER_BINDING: return state.read;
      case gl.RENDERBUFFER_BINDING: return state.renderbuffer;
      case gl.VERTEX_ARRAY_BINDING: return state.vertexArray;
      case gl.CURRENT_PROGRAM: return state.program;
      case gl.ACTIVE_TEXTURE: return state.unit;
      case gl.TEXTURE_BINDING_2D: return state.textures.get(`${state.unit} ${gl.TEXTURE_2D}`) ?? null;
      case gl.TEXTURE_BINDING_3D: return state.textures.get(`${state.unit} ${gl.TEXTURE_3D}`) ?? null;
      case gl.TEXTURE_BINDING_2D_ARRAY: return state.textures.get(`${state.unit} ${gl.TEXTURE_2D_ARRAY}`) ?? null;
      case gl.TEXTURE_BINDING_CUBE_MAP: return state.textures.get(`${state.unit} ${gl.TEXTURE_CUBE_MAP}`) ?? null;
      case gl.COPY_READ_BUFFER_BINDING: case gl.COPY_WRITE_BUFFER_BINDING: case gl.SAMPLER_BINDING: case gl.TRANSFORM_FEEDBACK_BINDING: case gl.TRANSFORM_FEEDBACK_BUFFER_BINDING: case gl.UNIFORM_BUFFER_BINDING: return null;
      case gl.VIEWPORT: return Int32Array.from(state.viewport);
      case gl.COLOR_WRITEMASK: return [...state.colorMask];
      case gl.COLOR_CLEAR_VALUE: return Float32Array.from(state.clearColor);
      case gl.DEPTH_WRITEMASK: return state.depthMask;
      case gl.BLEND: case gl.CULL_FACE: case gl.DEPTH_TEST: case gl.DITHER: case gl.POLYGON_OFFSET_FILL: case gl.SCISSOR_TEST: case gl.STENCIL_TEST: return state.on.has(name);
      case gl.UNPACK_FLIP_Y_WEBGL: case gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL: return !!state.unpack.get(name);
      // a browser says which WebGL it is before it says which OpenGL
      case gl.VERSION: return `WebGL 2.0 (${String(gl.getParameter(name))})`;
      case gl.SHADING_LANGUAGE_VERSION: return `WebGL GLSL ES 3.00 (${String(gl.getParameter(name))})`;
      default: return gl.getParameter(name);
    }
  }

  /** `texImage2D` and `texSubImage2D`: numbers go through, and a picture or a canvas gives its pixels. */
  private texture(call: 'texImage2D' | 'texSubImage2D', args: unknown[]): void {
    if (this.gone) return;
    const { native: gl, state } = this;
    const to = gl[call] as (...args: unknown[]) => void;
    const source = args[args.length - 1];
    if (source === null || typeof source !== 'object' || ArrayBuffer.isView(source) || source instanceof ArrayBuffer) return void to.call(gl, ...args);
    const read = pixelsOf(source);
    // a browser that is given a picture before it has loaded leaves the texture as it is
    if (!read) return;
    const [format, type] = args.slice(-3, -1) as [number, number];
    const { data, bytes } = laidOut(gl, read, format, state.unpack.get(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL) === true);
    const start = args.slice(0, call === 'texImage2D' ? 3 : 4);
    if (bytes !== 4) gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    to.call(gl, ...start, read.width, read.height, ...(call === 'texImage2D' ? [0] : []), format, type === gl.UNSIGNED_BYTE ? type : gl.UNSIGNED_BYTE, data);
    if (bytes !== 4) gl.pixelStorei(gl.UNPACK_ALIGNMENT, (state.unpack.get(gl.UNPACK_ALIGNMENT) as number | undefined) ?? 4);
  }
}

/** The pixels of an ImageData, a picture or a canvas; null when it has none yet. */
function pixelsOf(source: object): Pixels | null {
  if ('readPixels' in source) return (source as PixelSource).readPixels();
  const { data, width, height } = source as Partial<Pixels>;
  return data && width && height ? { data, width, height } : null;
}

/** RGBA pixels as a format has them: with their alpha multiplied in, and without the channels it leaves out. */
function laidOut(gl: WebGL2RenderingContext, { data, width, height }: Pixels, format: number, multiplied: boolean): { data: Uint8Array; bytes: number } {
  const channels = format === gl.RGB ? [0, 1, 2] : format === gl.LUMINANCE || format === gl.RED ? [0] : format === gl.ALPHA ? [3] : format === gl.LUMINANCE_ALPHA ? [0, 3] : [0, 1, 2, 3];
  if (channels.length === 4 && !multiplied) return { data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), bytes: 4 };
  const count = width * height;
  const out = new Uint8Array(count * channels.length);
  for (let i = 0; i < count; i++) {
    const alpha = multiplied ? (data[i * 4 + 3] ?? 255) / 255 : 1;
    channels.forEach((channel, k) => (out[i * channels.length + k] = Math.round((data[i * 4 + channel] ?? 0) * (channel === 3 ? 1 : alpha))));
  }
  return { data: out, bytes: channels.length };
}

function programOf(gl: ScreenGL, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type);
    if (!shader) continue;
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return program;
}

/** `gl instanceof WebGL2RenderingContext`: the class has no name on a phone, so it is asked for what only the second version can do. */
export const isWebGL2 = (gl: unknown): gl is WebGL2RenderingContext => typeof gl === 'object' && gl !== null && 'texStorage2D' in gl;
