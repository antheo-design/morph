import type { Phone } from '../phone.js';
import type { Props } from '../react.js';
import type { NativeAnswers } from './native.js';
import { RenderError } from '../errors.js';
import { GL_CONSTANTS } from './gl-constants.js';

/** One call to an OpenGL context: what it was given, buffers of numbers as plain lists. */
export interface GLCall {
  name: string;
  args: unknown[];
}

const CREATES = /^create(Buffer|Framebuffer|Program|Query|Renderbuffer|Sampler|Shader|Texture|TransformFeedback|VertexArray)$/;
const WEBGL2 = `beginQuery bindBufferBase bindBufferRange bindSampler bindTransformFeedback bindVertexArray blitFramebuffer clearBufferfi clearBufferfv clearBufferiv clearBufferuiv copyBufferSubData copyTexSubImage3D createQuery
  createSampler createTransformFeedback createVertexArray deleteQuery deleteSampler deleteTransformFeedback deleteVertexArray drawArraysInstanced drawBuffers drawElementsInstanced drawRangeElements endQuery endTransformFeedback framebufferTextureLayer
  beginTransformFeedback getActiveUniformBlockName getActiveUniforms getFragDataLocation getInternalformatParameter getQuery getQueryParameter getSamplerParameter getTransformFeedbackVarying getUniformBlockIndex getUniformIndices invalidateFramebuffer
  invalidateSubFramebuffer isQuery isSampler isTransformFeedback isVertexArray pauseTransformFeedback readBuffer resumeTransformFeedback samplerParameterf samplerParameteri texImage3D texStorage2D texStorage3D texSubImage3D
  transformFeedbackVaryings uniform1ui uniform1uiv uniform2ui uniform2uiv uniform3ui uniform3uiv uniform4ui uniform4uiv uniformBlockBinding uniformMatrix2x3fv uniformMatrix2x4fv uniformMatrix3x2fv uniformMatrix3x4fv uniformMatrix4x2fv
  uniformMatrix4x3fv vertexAttribDivisor vertexAttribI4i vertexAttribI4iv vertexAttribI4ui vertexAttribI4uiv vertexAttribIPointer`;
const WEBGL1 = `activeTexture attachShader bindAttribLocation bindBuffer bindFramebuffer bindRenderbuffer bindTexture blendColor blendEquation blendEquationSeparate blendFunc blendFuncSeparate bufferData bufferSubData checkFramebufferStatus clear
  clearColor clearDepth clearStencil colorMask compileShader copyTexImage2D copyTexSubImage2D createBuffer createFramebuffer createProgram createRenderbuffer createShader createTexture cullFace deleteBuffer deleteFramebuffer deleteProgram
  deleteRenderbuffer deleteShader deleteTexture depthFunc depthMask depthRange detachShader disable disableVertexAttribArray drawArrays drawElements enable enableVertexAttribArray finish flush framebufferRenderbuffer framebufferTexture2D frontFace
  generateMipmap getActiveAttrib getActiveUniform getAttachedShaders getAttribLocation getBufferParameter getContextAttributes getError getExtension getParameter getProgramInfoLog getProgramParameter getShaderInfoLog getShaderParameter
  getShaderPrecisionFormat getShaderSource getSupportedExtensions getUniformLocation hint isBuffer isContextLost isEnabled isFramebuffer isProgram isRenderbuffer isShader isTexture lineWidth linkProgram pixelStorei polygonOffset readPixels
  renderbufferStorage sampleCoverage scissor shaderSource stencilFunc stencilFuncSeparate stencilMask stencilMaskSeparate stencilOp stencilOpSeparate texImage2D texParameterf texParameteri texSubImage2D uniform1f uniform1fv uniform1i uniform1iv
  uniform2f uniform2fv uniform2i uniform2iv uniform3f uniform3fv uniform3i uniform3iv uniform4f uniform4fv uniform4i uniform4iv uniformMatrix2fv uniformMatrix3fv uniformMatrix4fv useProgram validateProgram vertexAttrib1f vertexAttrib1fv
  vertexAttrib2f vertexAttrib2fv vertexAttrib3f vertexAttrib3fv vertexAttrib4f vertexAttrib4fv vertexAttribPointer viewport`;
/** What a browser has and expo-gl only has a name for: it throws (UNIMPL_NATIVE_METHOD in its C++). */
const REFUSED = `getBufferSubData getFramebufferAttachmentParameter getRenderbufferParameter renderbufferStorageMultisample getUniform getVertexAttrib getVertexAttribOffset fenceSync isSync deleteSync clientWaitSync waitSync getSyncParameter
  getActiveUniformBlockParameter compressedTexImage2D compressedTexSubImage2D getTexParameter compressedTexImage3D compressedTexSubImage3D`;
/** Names of what is bound that its `getParameter` throws at. */
const UNKNOWN_BINDINGS = new Set(['COPY_READ_BUFFER_BINDING', 'COPY_WRITE_BUFFER_BINDING', 'DRAW_FRAMEBUFFER_BINDING', 'READ_FRAMEBUFFER_BINDING', 'RENDERBUFFER_BINDING', 'SAMPLER_BINDING', 'TEXTURE_BINDING_2D_ARRAY', 'TEXTURE_BINDING_2D', 'TEXTURE_BINDING_3D', 'TEXTURE_BINDING_CUBE_MAP', 'TRANSFORM_FEEDBACK_BINDING', 'TRANSFORM_FEEDBACK_BUFFER_BINDING', 'UNIFORM_BUFFER_BINDING', 'VERTEX_ARRAY_BINDING'].map((name) => GL_CONSTANTS[name]));

const names = (list: string): string[] => list.split(/\s+/);
const plain = (value: unknown): unknown => (ArrayBuffer.isView(value) ? Array.from(value as unknown as ArrayLike<number>) : value);

/** The uniforms a shader declares, as a driver would list them if all were used. */
function uniformsOf(source: string): { name: string; type: number; size: number }[] {
  const TYPES: Readonly<Record<string, string>> = { float: 'FLOAT', int: 'INT', bool: 'BOOL', vec2: 'FLOAT_VEC2', vec3: 'FLOAT_VEC3', vec4: 'FLOAT_VEC4', ivec2: 'INT_VEC2', mat3: 'FLOAT_MAT3', mat4: 'FLOAT_MAT4', sampler2D: 'SAMPLER_2D', samplerCube: 'SAMPLER_CUBE' };
  return [...source.matchAll(/\buniform\s+(?:(?:lowp|mediump|highp)\s+)?(\w+)\s+([^;]+);/g)].flatMap(([, type = '', list = '']) =>
    list.split(',').map((one) => {
      const [, name = '', array] = /^\s*(\w+)\s*(?:\[\s*(\w+)\s*\])?/.exec(one) ?? [];
      const size = array === undefined ? 1 : Number(/^\d+$/.test(array) ? array : (new RegExp(`(?:#define|\\bint)\\s+${array}\\s*=?\\s*(\\d+)`).exec(source)?.[1] ?? 1));
      return { name: array === undefined ? name : `${name}[0]`, type: GL_CONSTANTS[TYPES[type] ?? 'FLOAT'] ?? 0, size };
    }),
  );
}

const UNIFORM = /^uniform(?:Matrix)?\d/;

/**
 * An OpenGL context that draws nothing and writes down every call. Every shader compiles. `phone` is expo-gl's: it throws
 * where expo-gl's own code throws, has its extra calls, and answers questions the way its code does.
 */
export function recordingGL(told: (call: GLCall) => void, { phone = false, extensions = [] as readonly string[] } = {}): Record<string, unknown> {
  const sources = new Map<unknown, string>();
  const shaders = new Map<unknown, unknown[]>();
  let last = 0;
  const thing = (kind: string): object => ({ id: ++last, kind });
  const gl: Record<string, unknown> = { ...GL_CONSTANTS };
  const uniforms = (program: unknown): ReturnType<typeof uniformsOf> => [...new Map((shaders.get(program) ?? []).flatMap((s) => uniformsOf(sources.get(s) ?? '')).map((u) => [u.name, u])).values()];
  const answers: Record<string, (...args: never[]) => unknown> = {
    shaderSource: (shader: unknown, code: string) => void sources.set(shader, code),
    attachShader: (program: unknown, shader: unknown) => void shaders.set(program, [...(shaders.get(program) ?? []), shader]),
    getShaderParameter: () => true,
    getProgramParameter: (program: unknown, name: number) => (name === GL_CONSTANTS['ACTIVE_UNIFORMS'] ? uniforms(program).length : true),
    getActiveUniform: (program: unknown, index: number) => uniforms(program)[index] ?? null,
    getUniformLocation: (program: unknown, name: string) => (uniforms(program).some((u) => u.name.replace(/\[0\]$/, '') === name.replace(/\[0\]$/, '')) ? { id: ++last, kind: 'UniformLocation', name } : null),
    getAttribLocation: () => 0,
    getShaderInfoLog: () => '',
    getProgramInfoLog: () => '',
    checkFramebufferStatus: () => GL_CONSTANTS['FRAMEBUFFER_COMPLETE'],
    getError: () => 0,
    isContextLost: () => false,
    getContextAttributes: () => ({ alpha: true, depth: true, stencil: true, antialias: false, premultipliedAlpha: false }),
    getSupportedExtensions: () => [...extensions],
    // expo-gl knows the names of one extension, and gives every other the driver has as an empty object
    getExtension: (name: string) => (extensions.includes(name) ? (name === 'EXT_texture_filter_anisotropic' ? { TEXTURE_MAX_ANISOTROPY_EXT: 0x84fe, MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84ff } : {}) : null),
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    getParameter: (name: number) => {
      if (phone && UNKNOWN_BINDINGS.has(name)) throw new Error(`EXGL: getParameter() doesn't support gl.${name} yet!`);
      return name === GL_CONSTANTS['VERSION'] ? 'OpenGL ES 3.0' : name === GL_CONSTANTS['MAX_TEXTURE_SIZE'] ? 4096 : 16;
    },
    texImage2D: (...args: unknown[]) => pictured('texImage2D', args),
    texSubImage2D: (...args: unknown[]) => pictured('texSubImage2D', args),
  };
  /** expo-gl loads a picture only from a file on the phone; of anything else it makes a black texture without a word. */
  const pictured = (name: string, args: unknown[]): void => {
    const source = args[args.length - 1];
    if (!phone || source === null || ArrayBuffer.isView(source) || source instanceof ArrayBuffer) return;
    const uri = (source as { localUri?: unknown } | undefined)?.localUri;
    if (typeof uri !== 'string' || !uri.startsWith('file://')) throw new RenderError('prop', `gl.${name} is given ${source === undefined ? 'nothing' : 'an object'} where expo-gl reads numbers or { localUri } of a file: the texture stays black.`);
  };
  for (const name of names(`${WEBGL1} ${WEBGL2}`)) {
    const created = CREATES.exec(name)?.[1];
    gl[name] = (...args: unknown[]): unknown => {
      if (phone && UNIFORM.test(name) && !args[0]) throw new RenderError('prop', `gl.${name} is given no location, which expo-gl takes for location 0: it overwrites the uniform that is there.`);
      told({ name, args: args.map(plain) });
      return created ? thing(created) : ((answers[name] as ((...a: unknown[]) => unknown) | undefined)?.(...args) ?? null);
    };
  }
  if (phone) {
    for (const name of names(REFUSED)) {
      gl[name] = (): never => {
        throw new Error(`EXGL: ${name}() isn't implemented yet!`);
      };
    }
    for (const name of ['endFrameEXP', 'flushEXP']) gl[name] = (): void => told({ name, args: [] });
  }
  return gl;
}

let contexts = 0;

/** Makes a context that expo-gl's JavaScript finds by its number. Its calls are written down for as long as it is there. */
function newContext(phone: Phone, there: () => boolean, size: { drawingBufferWidth: number; drawingBufferHeight: number }): number {
  const id = ++contexts;
  const gl = recordingGL(({ name, args }) => void (there() && phone.called('expo-gl', name, args)), { phone: true, extensions: ['EXT_color_buffer_float', 'KHR_parallel_shader_compile', 'OES_texture_float_linear', 'EXT_texture_filter_anisotropic'] });
  const all = (phone.realm.global['__EXGLContexts'] ??= {}) as Record<string, unknown>;
  all[String(id)] = Object.assign(gl, { contextId: id, supportsWebGL2: true, ...size });
  return id;
}

/** expo-gl's module: contexts that have no view, which take a moment to come. */
export function glModule(phone: Phone): NativeAnswers {
  const there = new Set<number>();
  return {
    createContextAsync: () => {
      const id: number = newContext(phone, () => there.has(id), { drawingBufferWidth: 0, drawingBufferHeight: 0 });
      there.add(id);
      return { exglCtxId: id };
    },
    destroyContextAsync: (id: number) => there.delete(id),
  };
}

/**
 * The view of expo-gl. Its context comes in an event once the view is laid out, never sooner, and is gone with the view.
 * What is called on it is in `screen.calls`, under `expo-gl`.
 */
export function glView(phone: Phone, View: (props: Props) => unknown): (props: Props) => unknown {
  const { React } = phone;
  return function GL(props: Props): unknown {
    const { onSurfaceCreate, ...rest } = props;
    const start = React.useRef(onSurfaceCreate as (event: object) => void);
    React.useEffect(() => {
      let there = true;
      phone.soon(() => {
        if (!there) return;
        const id = newContext(phone, () => there, { drawingBufferWidth: 780, drawingBufferHeight: 1688 });
        start.current({ nativeEvent: { exglCtxId: id } });
      });
      return () => {
        there = false;
      };
    }, []);
    return React.createElement(View, rest);
  };
}
