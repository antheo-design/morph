/**
 * The types of WebGL, by the names of its specification. A project without the DOM's types has none of them, and expo-gl
 * takes for granted that they are there. A context of WebGL 1 is one of WebGL 2 on a phone, so both have one type.
 */

type Constant =
  | 'READ_BUFFER' | 'UNPACK_ROW_LENGTH' | 'UNPACK_SKIP_ROWS' | 'UNPACK_SKIP_PIXELS' | 'PACK_ROW_LENGTH' | 'PACK_SKIP_ROWS' | 'PACK_SKIP_PIXELS' | 'COLOR' | 'DEPTH' | 'STENCIL' | 'RED' | 'RGB8'
  | 'RGB10_A2' | 'TEXTURE_BINDING_3D' | 'UNPACK_SKIP_IMAGES' | 'UNPACK_IMAGE_HEIGHT' | 'TEXTURE_3D' | 'TEXTURE_WRAP_R' | 'MAX_3D_TEXTURE_SIZE' | 'UNSIGNED_INT_2_10_10_10_REV'
  | 'MAX_ELEMENTS_VERTICES' | 'MAX_ELEMENTS_INDICES' | 'TEXTURE_MIN_LOD' | 'TEXTURE_MAX_LOD' | 'TEXTURE_BASE_LEVEL' | 'TEXTURE_MAX_LEVEL' | 'MIN' | 'MAX' | 'DEPTH_COMPONENT24'
  | 'MAX_TEXTURE_LOD_BIAS' | 'TEXTURE_COMPARE_MODE' | 'TEXTURE_COMPARE_FUNC' | 'CURRENT_QUERY' | 'QUERY_RESULT' | 'QUERY_RESULT_AVAILABLE' | 'STREAM_READ' | 'STREAM_COPY' | 'STATIC_READ'
  | 'STATIC_COPY' | 'DYNAMIC_READ' | 'DYNAMIC_COPY' | 'MAX_DRAW_BUFFERS' | 'DRAW_BUFFER0' | 'DRAW_BUFFER1' | 'DRAW_BUFFER2' | 'DRAW_BUFFER3' | 'DRAW_BUFFER4' | 'DRAW_BUFFER5' | 'DRAW_BUFFER6'
  | 'DRAW_BUFFER7' | 'DRAW_BUFFER8' | 'DRAW_BUFFER9' | 'DRAW_BUFFER10' | 'DRAW_BUFFER11' | 'DRAW_BUFFER12' | 'DRAW_BUFFER13' | 'DRAW_BUFFER14' | 'DRAW_BUFFER15' | 'MAX_FRAGMENT_UNIFORM_COMPONENTS'
  | 'MAX_VERTEX_UNIFORM_COMPONENTS' | 'SAMPLER_3D' | 'SAMPLER_2D_SHADOW' | 'FRAGMENT_SHADER_DERIVATIVE_HINT' | 'PIXEL_PACK_BUFFER' | 'PIXEL_UNPACK_BUFFER' | 'PIXEL_PACK_BUFFER_BINDING'
  | 'PIXEL_UNPACK_BUFFER_BINDING' | 'FLOAT_MAT2x3' | 'FLOAT_MAT2x4' | 'FLOAT_MAT3x2' | 'FLOAT_MAT3x4' | 'FLOAT_MAT4x2' | 'FLOAT_MAT4x3' | 'SRGB' | 'SRGB8' | 'SRGB8_ALPHA8' | 'COMPARE_REF_TO_TEXTURE'
  | 'RGBA32F' | 'RGB32F' | 'RGBA16F' | 'RGB16F' | 'VERTEX_ATTRIB_ARRAY_INTEGER' | 'MAX_ARRAY_TEXTURE_LAYERS' | 'MIN_PROGRAM_TEXEL_OFFSET' | 'MAX_PROGRAM_TEXEL_OFFSET' | 'MAX_VARYING_COMPONENTS'
  | 'TEXTURE_2D_ARRAY' | 'TEXTURE_BINDING_2D_ARRAY' | 'R11F_G11F_B10F' | 'UNSIGNED_INT_10F_11F_11F_REV' | 'RGB9_E5' | 'UNSIGNED_INT_5_9_9_9_REV' | 'TRANSFORM_FEEDBACK_BUFFER_MODE'
  | 'MAX_TRANSFORM_FEEDBACK_SEPARATE_COMPONENTS' | 'TRANSFORM_FEEDBACK_VARYINGS' | 'TRANSFORM_FEEDBACK_BUFFER_START' | 'TRANSFORM_FEEDBACK_BUFFER_SIZE' | 'TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN'
  | 'RASTERIZER_DISCARD' | 'MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS' | 'MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS' | 'INTERLEAVED_ATTRIBS' | 'SEPARATE_ATTRIBS' | 'TRANSFORM_FEEDBACK_BUFFER'
  | 'TRANSFORM_FEEDBACK_BUFFER_BINDING' | 'RGBA32UI' | 'RGB32UI' | 'RGBA16UI' | 'RGB16UI' | 'RGBA8UI' | 'RGB8UI' | 'RGBA32I' | 'RGB32I' | 'RGBA16I' | 'RGB16I' | 'RGBA8I' | 'RGB8I' | 'RED_INTEGER'
  | 'RGB_INTEGER' | 'RGBA_INTEGER' | 'SAMPLER_2D_ARRAY' | 'SAMPLER_2D_ARRAY_SHADOW' | 'SAMPLER_CUBE_SHADOW' | 'UNSIGNED_INT_VEC2' | 'UNSIGNED_INT_VEC3' | 'UNSIGNED_INT_VEC4' | 'INT_SAMPLER_2D'
  | 'INT_SAMPLER_3D' | 'INT_SAMPLER_CUBE' | 'INT_SAMPLER_2D_ARRAY' | 'UNSIGNED_INT_SAMPLER_2D' | 'UNSIGNED_INT_SAMPLER_3D' | 'UNSIGNED_INT_SAMPLER_CUBE' | 'UNSIGNED_INT_SAMPLER_2D_ARRAY'
  | 'DEPTH_COMPONENT32F' | 'DEPTH32F_STENCIL8' | 'FLOAT_32_UNSIGNED_INT_24_8_REV' | 'FRAMEBUFFER_ATTACHMENT_COLOR_ENCODING' | 'FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE'
  | 'FRAMEBUFFER_ATTACHMENT_RED_SIZE' | 'FRAMEBUFFER_ATTACHMENT_GREEN_SIZE' | 'FRAMEBUFFER_ATTACHMENT_BLUE_SIZE' | 'FRAMEBUFFER_ATTACHMENT_ALPHA_SIZE' | 'FRAMEBUFFER_ATTACHMENT_DEPTH_SIZE'
  | 'FRAMEBUFFER_ATTACHMENT_STENCIL_SIZE' | 'FRAMEBUFFER_DEFAULT' | 'UNSIGNED_INT_24_8' | 'DEPTH24_STENCIL8' | 'UNSIGNED_NORMALIZED' | 'DRAW_FRAMEBUFFER_BINDING' | 'READ_FRAMEBUFFER'
  | 'DRAW_FRAMEBUFFER' | 'READ_FRAMEBUFFER_BINDING' | 'RENDERBUFFER_SAMPLES' | 'FRAMEBUFFER_ATTACHMENT_TEXTURE_LAYER' | 'MAX_COLOR_ATTACHMENTS' | 'COLOR_ATTACHMENT1' | 'COLOR_ATTACHMENT2'
  | 'COLOR_ATTACHMENT3' | 'COLOR_ATTACHMENT4' | 'COLOR_ATTACHMENT5' | 'COLOR_ATTACHMENT6' | 'COLOR_ATTACHMENT7' | 'COLOR_ATTACHMENT8' | 'COLOR_ATTACHMENT9' | 'COLOR_ATTACHMENT10'
  | 'COLOR_ATTACHMENT11' | 'COLOR_ATTACHMENT12' | 'COLOR_ATTACHMENT13' | 'COLOR_ATTACHMENT14' | 'COLOR_ATTACHMENT15' | 'FRAMEBUFFER_INCOMPLETE_MULTISAMPLE' | 'MAX_SAMPLES' | 'HALF_FLOAT' | 'RG'
  | 'RG_INTEGER' | 'R8' | 'RG8' | 'R16F' | 'R32F' | 'RG16F' | 'RG32F' | 'R8I' | 'R8UI' | 'R16I' | 'R16UI' | 'R32I' | 'R32UI' | 'RG8I' | 'RG8UI' | 'RG16I' | 'RG16UI' | 'RG32I' | 'RG32UI'
  | 'VERTEX_ARRAY_BINDING' | 'R8_SNORM' | 'RG8_SNORM' | 'RGB8_SNORM' | 'RGBA8_SNORM' | 'SIGNED_NORMALIZED' | 'COPY_READ_BUFFER' | 'COPY_WRITE_BUFFER' | 'COPY_READ_BUFFER_BINDING'
  | 'COPY_WRITE_BUFFER_BINDING' | 'UNIFORM_BUFFER' | 'UNIFORM_BUFFER_BINDING' | 'UNIFORM_BUFFER_START' | 'UNIFORM_BUFFER_SIZE' | 'MAX_VERTEX_UNIFORM_BLOCKS' | 'MAX_FRAGMENT_UNIFORM_BLOCKS'
  | 'MAX_COMBINED_UNIFORM_BLOCKS' | 'MAX_UNIFORM_BUFFER_BINDINGS' | 'MAX_UNIFORM_BLOCK_SIZE' | 'MAX_COMBINED_VERTEX_UNIFORM_COMPONENTS' | 'MAX_COMBINED_FRAGMENT_UNIFORM_COMPONENTS'
  | 'UNIFORM_BUFFER_OFFSET_ALIGNMENT' | 'ACTIVE_UNIFORM_BLOCKS' | 'UNIFORM_TYPE' | 'UNIFORM_SIZE' | 'UNIFORM_BLOCK_INDEX' | 'UNIFORM_OFFSET' | 'UNIFORM_ARRAY_STRIDE' | 'UNIFORM_MATRIX_STRIDE'
  | 'UNIFORM_IS_ROW_MAJOR' | 'UNIFORM_BLOCK_BINDING' | 'UNIFORM_BLOCK_DATA_SIZE' | 'UNIFORM_BLOCK_ACTIVE_UNIFORMS' | 'UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES'
  | 'UNIFORM_BLOCK_REFERENCED_BY_VERTEX_SHADER' | 'UNIFORM_BLOCK_REFERENCED_BY_FRAGMENT_SHADER' | 'INVALID_INDEX' | 'MAX_VERTEX_OUTPUT_COMPONENTS' | 'MAX_FRAGMENT_INPUT_COMPONENTS'
  | 'MAX_SERVER_WAIT_TIMEOUT' | 'OBJECT_TYPE' | 'SYNC_CONDITION' | 'SYNC_STATUS' | 'SYNC_FLAGS' | 'SYNC_FENCE' | 'SYNC_GPU_COMMANDS_COMPLETE' | 'UNSIGNALED' | 'SIGNALED' | 'ALREADY_SIGNALED'
  | 'TIMEOUT_EXPIRED' | 'CONDITION_SATISFIED' | 'WAIT_FAILED' | 'SYNC_FLUSH_COMMANDS_BIT' | 'VERTEX_ATTRIB_ARRAY_DIVISOR' | 'ANY_SAMPLES_PASSED' | 'ANY_SAMPLES_PASSED_CONSERVATIVE'
  | 'SAMPLER_BINDING' | 'RGB10_A2UI' | 'INT_2_10_10_10_REV' | 'TRANSFORM_FEEDBACK' | 'TRANSFORM_FEEDBACK_PAUSED' | 'TRANSFORM_FEEDBACK_ACTIVE' | 'TRANSFORM_FEEDBACK_BINDING'
  | 'TEXTURE_IMMUTABLE_FORMAT' | 'MAX_ELEMENT_INDEX' | 'TEXTURE_IMMUTABLE_LEVELS' | 'TIMEOUT_IGNORED' | 'MAX_CLIENT_WAIT_TIMEOUT_WEBGL' | 'DEPTH_BUFFER_BIT' | 'STENCIL_BUFFER_BIT'
  | 'COLOR_BUFFER_BIT' | 'POINTS' | 'LINES' | 'LINE_LOOP' | 'LINE_STRIP' | 'TRIANGLES' | 'TRIANGLE_STRIP' | 'TRIANGLE_FAN' | 'ZERO' | 'ONE' | 'SRC_COLOR' | 'ONE_MINUS_SRC_COLOR' | 'SRC_ALPHA'
  | 'ONE_MINUS_SRC_ALPHA' | 'DST_ALPHA' | 'ONE_MINUS_DST_ALPHA' | 'DST_COLOR' | 'ONE_MINUS_DST_COLOR' | 'SRC_ALPHA_SATURATE' | 'FUNC_ADD' | 'BLEND_EQUATION' | 'BLEND_EQUATION_RGB'
  | 'BLEND_EQUATION_ALPHA' | 'FUNC_SUBTRACT' | 'FUNC_REVERSE_SUBTRACT' | 'BLEND_DST_RGB' | 'BLEND_SRC_RGB' | 'BLEND_DST_ALPHA' | 'BLEND_SRC_ALPHA' | 'CONSTANT_COLOR' | 'ONE_MINUS_CONSTANT_COLOR'
  | 'CONSTANT_ALPHA' | 'ONE_MINUS_CONSTANT_ALPHA' | 'BLEND_COLOR' | 'ARRAY_BUFFER' | 'ELEMENT_ARRAY_BUFFER' | 'ARRAY_BUFFER_BINDING' | 'ELEMENT_ARRAY_BUFFER_BINDING' | 'STREAM_DRAW' | 'STATIC_DRAW'
  | 'DYNAMIC_DRAW' | 'BUFFER_SIZE' | 'BUFFER_USAGE' | 'CURRENT_VERTEX_ATTRIB' | 'FRONT' | 'BACK' | 'FRONT_AND_BACK' | 'CULL_FACE' | 'BLEND' | 'DITHER' | 'STENCIL_TEST' | 'DEPTH_TEST'
  | 'SCISSOR_TEST' | 'POLYGON_OFFSET_FILL' | 'SAMPLE_ALPHA_TO_COVERAGE' | 'SAMPLE_COVERAGE' | 'NO_ERROR' | 'INVALID_ENUM' | 'INVALID_VALUE' | 'INVALID_OPERATION' | 'OUT_OF_MEMORY' | 'CW' | 'CCW'
  | 'LINE_WIDTH' | 'ALIASED_POINT_SIZE_RANGE' | 'ALIASED_LINE_WIDTH_RANGE' | 'CULL_FACE_MODE' | 'FRONT_FACE' | 'DEPTH_RANGE' | 'DEPTH_WRITEMASK' | 'DEPTH_CLEAR_VALUE' | 'DEPTH_FUNC'
  | 'STENCIL_CLEAR_VALUE' | 'STENCIL_FUNC' | 'STENCIL_FAIL' | 'STENCIL_PASS_DEPTH_FAIL' | 'STENCIL_PASS_DEPTH_PASS' | 'STENCIL_REF' | 'STENCIL_VALUE_MASK' | 'STENCIL_WRITEMASK' | 'STENCIL_BACK_FUNC'
  | 'STENCIL_BACK_FAIL' | 'STENCIL_BACK_PASS_DEPTH_FAIL' | 'STENCIL_BACK_PASS_DEPTH_PASS' | 'STENCIL_BACK_REF' | 'STENCIL_BACK_VALUE_MASK' | 'STENCIL_BACK_WRITEMASK' | 'VIEWPORT' | 'SCISSOR_BOX'
  | 'COLOR_CLEAR_VALUE' | 'COLOR_WRITEMASK' | 'UNPACK_ALIGNMENT' | 'PACK_ALIGNMENT' | 'MAX_TEXTURE_SIZE' | 'MAX_VIEWPORT_DIMS' | 'SUBPIXEL_BITS' | 'RED_BITS' | 'GREEN_BITS' | 'BLUE_BITS'
  | 'ALPHA_BITS' | 'DEPTH_BITS' | 'STENCIL_BITS' | 'POLYGON_OFFSET_UNITS' | 'POLYGON_OFFSET_FACTOR' | 'TEXTURE_BINDING_2D' | 'SAMPLE_BUFFERS' | 'SAMPLES' | 'SAMPLE_COVERAGE_VALUE'
  | 'SAMPLE_COVERAGE_INVERT' | 'COMPRESSED_TEXTURE_FORMATS' | 'DONT_CARE' | 'FASTEST' | 'NICEST' | 'GENERATE_MIPMAP_HINT' | 'BYTE' | 'UNSIGNED_BYTE' | 'SHORT' | 'UNSIGNED_SHORT' | 'INT'
  | 'UNSIGNED_INT' | 'FLOAT' | 'DEPTH_COMPONENT' | 'ALPHA' | 'RGB' | 'RGBA' | 'LUMINANCE' | 'LUMINANCE_ALPHA' | 'UNSIGNED_SHORT_4_4_4_4' | 'UNSIGNED_SHORT_5_5_5_1' | 'UNSIGNED_SHORT_5_6_5'
  | 'FRAGMENT_SHADER' | 'VERTEX_SHADER' | 'MAX_VERTEX_ATTRIBS' | 'MAX_VERTEX_UNIFORM_VECTORS' | 'MAX_VARYING_VECTORS' | 'MAX_COMBINED_TEXTURE_IMAGE_UNITS' | 'MAX_VERTEX_TEXTURE_IMAGE_UNITS'
  | 'MAX_TEXTURE_IMAGE_UNITS' | 'MAX_FRAGMENT_UNIFORM_VECTORS' | 'SHADER_TYPE' | 'DELETE_STATUS' | 'LINK_STATUS' | 'VALIDATE_STATUS' | 'ATTACHED_SHADERS' | 'ACTIVE_UNIFORMS' | 'ACTIVE_ATTRIBUTES'
  | 'SHADING_LANGUAGE_VERSION' | 'CURRENT_PROGRAM' | 'NEVER' | 'LESS' | 'EQUAL' | 'LEQUAL' | 'GREATER' | 'NOTEQUAL' | 'GEQUAL' | 'ALWAYS' | 'KEEP' | 'REPLACE' | 'INCR' | 'DECR' | 'INVERT'
  | 'INCR_WRAP' | 'DECR_WRAP' | 'VENDOR' | 'RENDERER' | 'VERSION' | 'NEAREST' | 'LINEAR' | 'NEAREST_MIPMAP_NEAREST' | 'LINEAR_MIPMAP_NEAREST' | 'NEAREST_MIPMAP_LINEAR' | 'LINEAR_MIPMAP_LINEAR'
  | 'TEXTURE_MAG_FILTER' | 'TEXTURE_MIN_FILTER' | 'TEXTURE_WRAP_S' | 'TEXTURE_WRAP_T' | 'TEXTURE_2D' | 'TEXTURE' | 'TEXTURE_CUBE_MAP' | 'TEXTURE_BINDING_CUBE_MAP' | 'TEXTURE_CUBE_MAP_POSITIVE_X'
  | 'TEXTURE_CUBE_MAP_NEGATIVE_X' | 'TEXTURE_CUBE_MAP_POSITIVE_Y' | 'TEXTURE_CUBE_MAP_NEGATIVE_Y' | 'TEXTURE_CUBE_MAP_POSITIVE_Z' | 'TEXTURE_CUBE_MAP_NEGATIVE_Z' | 'MAX_CUBE_MAP_TEXTURE_SIZE'
  | 'TEXTURE0' | 'TEXTURE1' | 'TEXTURE2' | 'TEXTURE3' | 'TEXTURE4' | 'TEXTURE5' | 'TEXTURE6' | 'TEXTURE7' | 'TEXTURE8' | 'TEXTURE9' | 'TEXTURE10' | 'TEXTURE11' | 'TEXTURE12' | 'TEXTURE13'
  | 'TEXTURE14' | 'TEXTURE15' | 'TEXTURE16' | 'TEXTURE17' | 'TEXTURE18' | 'TEXTURE19' | 'TEXTURE20' | 'TEXTURE21' | 'TEXTURE22' | 'TEXTURE23' | 'TEXTURE24' | 'TEXTURE25' | 'TEXTURE26' | 'TEXTURE27'
  | 'TEXTURE28' | 'TEXTURE29' | 'TEXTURE30' | 'TEXTURE31' | 'ACTIVE_TEXTURE' | 'REPEAT' | 'CLAMP_TO_EDGE' | 'MIRRORED_REPEAT' | 'FLOAT_VEC2' | 'FLOAT_VEC3' | 'FLOAT_VEC4' | 'INT_VEC2' | 'INT_VEC3'
  | 'INT_VEC4' | 'BOOL' | 'BOOL_VEC2' | 'BOOL_VEC3' | 'BOOL_VEC4' | 'FLOAT_MAT2' | 'FLOAT_MAT3' | 'FLOAT_MAT4' | 'SAMPLER_2D' | 'SAMPLER_CUBE' | 'VERTEX_ATTRIB_ARRAY_ENABLED'
  | 'VERTEX_ATTRIB_ARRAY_SIZE' | 'VERTEX_ATTRIB_ARRAY_STRIDE' | 'VERTEX_ATTRIB_ARRAY_TYPE' | 'VERTEX_ATTRIB_ARRAY_NORMALIZED' | 'VERTEX_ATTRIB_ARRAY_POINTER' | 'VERTEX_ATTRIB_ARRAY_BUFFER_BINDING'
  | 'IMPLEMENTATION_COLOR_READ_TYPE' | 'IMPLEMENTATION_COLOR_READ_FORMAT' | 'COMPILE_STATUS' | 'LOW_FLOAT' | 'MEDIUM_FLOAT' | 'HIGH_FLOAT' | 'LOW_INT' | 'MEDIUM_INT' | 'HIGH_INT' | 'FRAMEBUFFER'
  | 'RENDERBUFFER' | 'RGBA4' | 'RGB5_A1' | 'RGBA8' | 'RGB565' | 'DEPTH_COMPONENT16' | 'STENCIL_INDEX8' | 'DEPTH_STENCIL' | 'RENDERBUFFER_WIDTH' | 'RENDERBUFFER_HEIGHT'
  | 'RENDERBUFFER_INTERNAL_FORMAT' | 'RENDERBUFFER_RED_SIZE' | 'RENDERBUFFER_GREEN_SIZE' | 'RENDERBUFFER_BLUE_SIZE' | 'RENDERBUFFER_ALPHA_SIZE' | 'RENDERBUFFER_DEPTH_SIZE'
  | 'RENDERBUFFER_STENCIL_SIZE' | 'FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE' | 'FRAMEBUFFER_ATTACHMENT_OBJECT_NAME' | 'FRAMEBUFFER_ATTACHMENT_TEXTURE_LEVEL'
  | 'FRAMEBUFFER_ATTACHMENT_TEXTURE_CUBE_MAP_FACE' | 'COLOR_ATTACHMENT0' | 'DEPTH_ATTACHMENT' | 'STENCIL_ATTACHMENT' | 'DEPTH_STENCIL_ATTACHMENT' | 'NONE' | 'FRAMEBUFFER_COMPLETE'
  | 'FRAMEBUFFER_INCOMPLETE_ATTACHMENT' | 'FRAMEBUFFER_INCOMPLETE_MISSING_ATTACHMENT' | 'FRAMEBUFFER_INCOMPLETE_DIMENSIONS' | 'FRAMEBUFFER_UNSUPPORTED' | 'FRAMEBUFFER_BINDING'
  | 'RENDERBUFFER_BINDING' | 'MAX_RENDERBUFFER_SIZE' | 'INVALID_FRAMEBUFFER_OPERATION' | 'UNPACK_FLIP_Y_WEBGL' | 'UNPACK_PREMULTIPLY_ALPHA_WEBGL' | 'CONTEXT_LOST_WEBGL'
  | 'UNPACK_COLORSPACE_CONVERSION_WEBGL' | 'BROWSER_DEFAULT_WEBGL';

/** The things a context makes. What is in them is the driver's. */
export type WebGLBuffer = object;
export type WebGLFramebuffer = object;
export type WebGLProgram = object;
export type WebGLQuery = object;
export type WebGLRenderbuffer = object;
export type WebGLSampler = object;
export type WebGLShader = object;
export type WebGLSync = object;
export type WebGLTexture = object;
export type WebGLTransformFeedback = object;
export type WebGLUniformLocation = object;
export type WebGLVertexArrayObject = object;

export interface WebGLActiveInfo {
  readonly name: string;
  readonly size: number;
  readonly type: number;
}

export interface WebGLShaderPrecisionFormat {
  readonly precision: number;
  readonly rangeMax: number;
  readonly rangeMin: number;
}

export interface WebGLContextAttributes {
  alpha?: boolean;
  antialias?: boolean;
  depth?: boolean;
  desynchronized?: boolean;
  failIfMajorPerformanceCaveat?: boolean;
  powerPreference?: 'default' | 'high-performance' | 'low-power';
  premultipliedAlpha?: boolean;
  preserveDrawingBuffer?: boolean;
  stencil?: boolean;
}

type Float32List = Float32Array | number[];
type Int32List = Int32Array | number[];
type Uint32List = Uint32Array | number[];

/** What a texture can be filled from: a picture that has loaded, another canvas, or an ImageData. */
export type TextureSource = object;

export interface WebGL2RenderingContext extends Readonly<Record<Constant, number>> {
  /** the canvas it draws on */
  readonly canvas: any; // eslint-disable-line @typescript-eslint/no-explicit-any -- a canvas on the screen or off it, which code asks for its size
  readonly drawingBufferWidth: number;
  readonly drawingBufferHeight: number;
  drawingBufferColorSpace: string;
  unpackColorSpace: string;
  getContextAttributes(): WebGLContextAttributes | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each extension has names of its own
  getExtension(name: string): any;
  beginQuery(target: number, query: WebGLQuery): void;
  beginTransformFeedback(primitiveMode: number): void;
  bindBufferBase(target: number, index: number, buffer: WebGLBuffer | null): void;
  bindBufferRange(target: number, index: number, buffer: WebGLBuffer | null, offset: number, size: number): void;
  bindSampler(unit: number, sampler: WebGLSampler | null): void;
  bindTransformFeedback(target: number, tf: WebGLTransformFeedback | null): void;
  bindVertexArray(array: WebGLVertexArrayObject | null): void;
  blitFramebuffer(srcX0: number, srcY0: number, srcX1: number, srcY1: number, dstX0: number, dstY0: number, dstX1: number, dstY1: number, mask: number, filter: number): void;
  clearBufferfi(buffer: number, drawbuffer: number, depth: number, stencil: number): void;
  clearBufferfv(buffer: number, drawbuffer: number, values: Float32List, srcOffset?: number): void;
  clearBufferfv(buffer: number, drawbuffer: number, values: Iterable<number>, srcOffset?: number): void;
  clearBufferiv(buffer: number, drawbuffer: number, values: Int32List, srcOffset?: number): void;
  clearBufferiv(buffer: number, drawbuffer: number, values: Iterable<number>, srcOffset?: number): void;
  clearBufferuiv(buffer: number, drawbuffer: number, values: Uint32List, srcOffset?: number): void;
  clearBufferuiv(buffer: number, drawbuffer: number, values: Iterable<number>, srcOffset?: number): void;
  clientWaitSync(sync: WebGLSync, flags: number, timeout: number): number;
  compressedTexImage3D(target: number, level: number, internalformat: number, width: number, height: number, depth: number, border: number, imageSize: number, offset: number): void;
  compressedTexImage3D(target: number, level: number, internalformat: number, width: number, height: number, depth: number, border: number, srcData: ArrayBufferView, srcOffset?: number, srcLengthOverride?: number): void;
  compressedTexSubImage3D(target: number, level: number, xoffset: number, yoffset: number, zoffset: number, width: number, height: number, depth: number, format: number, imageSize: number, offset: number): void;
  compressedTexSubImage3D(target: number, level: number, xoffset: number, yoffset: number, zoffset: number, width: number, height: number, depth: number, format: number, srcData: ArrayBufferView, srcOffset?: number, srcLengthOverride?: number): void;
  copyBufferSubData(readTarget: number, writeTarget: number, readOffset: number, writeOffset: number, size: number): void;
  copyTexSubImage3D(target: number, level: number, xoffset: number, yoffset: number, zoffset: number, x: number, y: number, width: number, height: number): void;
  createQuery(): WebGLQuery;
  createSampler(): WebGLSampler;
  createTransformFeedback(): WebGLTransformFeedback;
  createVertexArray(): WebGLVertexArrayObject;
  deleteQuery(query: WebGLQuery | null): void;
  deleteSampler(sampler: WebGLSampler | null): void;
  deleteSync(sync: WebGLSync | null): void;
  deleteTransformFeedback(tf: WebGLTransformFeedback | null): void;
  deleteVertexArray(vertexArray: WebGLVertexArrayObject | null): void;
  drawArraysInstanced(mode: number, first: number, count: number, instanceCount: number): void;
  drawBuffers(buffers: number[]): void;
  drawBuffers(buffers: Iterable<number>): void;
  drawElementsInstanced(mode: number, count: number, type: number, offset: number, instanceCount: number): void;
  drawRangeElements(mode: number, start: number, end: number, count: number, type: number, offset: number): void;
  endQuery(target: number): void;
  endTransformFeedback(): void;
  fenceSync(condition: number, flags: number): WebGLSync | null;
  framebufferTextureLayer(target: number, attachment: number, texture: WebGLTexture | null, level: number, layer: number): void;
  getActiveUniformBlockName(program: WebGLProgram, uniformBlockIndex: number): string | null;
  getActiveUniformBlockParameter(program: WebGLProgram, uniformBlockIndex: number, pname: number): any;
  getActiveUniforms(program: WebGLProgram, uniformIndices: number[], pname: number): any;
  getActiveUniforms(program: WebGLProgram, uniformIndices: Iterable<number>, pname: number): any;
  getBufferSubData(target: number, srcByteOffset: number, dstBuffer: ArrayBufferView, dstOffset?: number, length?: number): void;
  getFragDataLocation(program: WebGLProgram, name: string): number;
  getIndexedParameter(target: number, index: number): any;
  getInternalformatParameter(target: number, internalformat: number, pname: number): any;
  getQuery(target: number, pname: number): WebGLQuery | null;
  getQueryParameter(query: WebGLQuery, pname: number): any;
  getSamplerParameter(sampler: WebGLSampler, pname: number): any;
  getSyncParameter(sync: WebGLSync, pname: number): any;
  getTransformFeedbackVarying(program: WebGLProgram, index: number): WebGLActiveInfo | null;
  getUniformBlockIndex(program: WebGLProgram, uniformBlockName: string): number;
  getUniformIndices(program: WebGLProgram, uniformNames: string[]): number[] | null;
  getUniformIndices(program: WebGLProgram, uniformNames: Iterable<string>): number[] | null;
  invalidateFramebuffer(target: number, attachments: number[]): void;
  invalidateFramebuffer(target: number, attachments: Iterable<number>): void;
  invalidateSubFramebuffer(target: number, attachments: number[], x: number, y: number, width: number, height: number): void;
  invalidateSubFramebuffer(target: number, attachments: Iterable<number>, x: number, y: number, width: number, height: number): void;
  isQuery(query: WebGLQuery | null): boolean;
  isSampler(sampler: WebGLSampler | null): boolean;
  isSync(sync: WebGLSync | null): boolean;
  isTransformFeedback(tf: WebGLTransformFeedback | null): boolean;
  isVertexArray(vertexArray: WebGLVertexArrayObject | null): boolean;
  pauseTransformFeedback(): void;
  readBuffer(src: number): void;
  renderbufferStorageMultisample(target: number, samples: number, internalformat: number, width: number, height: number): void;
  resumeTransformFeedback(): void;
  samplerParameterf(sampler: WebGLSampler, pname: number, param: number): void;
  samplerParameteri(sampler: WebGLSampler, pname: number, param: number): void;
  texImage3D(target: number, level: number, internalformat: number, width: number, height: number, depth: number, border: number, format: number, type: number, pboOffset: number): void;
  texImage3D(target: number, level: number, internalformat: number, width: number, height: number, depth: number, border: number, format: number, type: number, source: TextureSource): void;
  texImage3D(target: number, level: number, internalformat: number, width: number, height: number, depth: number, border: number, format: number, type: number, srcData: ArrayBufferView | null): void;
  texImage3D(target: number, level: number, internalformat: number, width: number, height: number, depth: number, border: number, format: number, type: number, srcData: ArrayBufferView, srcOffset: number): void;
  texStorage2D(target: number, levels: number, internalformat: number, width: number, height: number): void;
  texStorage3D(target: number, levels: number, internalformat: number, width: number, height: number, depth: number): void;
  texSubImage3D(target: number, level: number, xoffset: number, yoffset: number, zoffset: number, width: number, height: number, depth: number, format: number, type: number, pboOffset: number): void;
  texSubImage3D(target: number, level: number, xoffset: number, yoffset: number, zoffset: number, width: number, height: number, depth: number, format: number, type: number, source: TextureSource): void;
  texSubImage3D(target: number, level: number, xoffset: number, yoffset: number, zoffset: number, width: number, height: number, depth: number, format: number, type: number, srcData: ArrayBufferView | null, srcOffset?: number): void;
  transformFeedbackVaryings(program: WebGLProgram, varyings: string[], bufferMode: number): void;
  transformFeedbackVaryings(program: WebGLProgram, varyings: Iterable<string>, bufferMode: number): void;
  uniform1ui(location: WebGLUniformLocation | null, v0: number): void;
  uniform1uiv(location: WebGLUniformLocation | null, data: Uint32List, srcOffset?: number, srcLength?: number): void;
  uniform1uiv(location: WebGLUniformLocation | null, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniform2ui(location: WebGLUniformLocation | null, v0: number, v1: number): void;
  uniform2uiv(location: WebGLUniformLocation | null, data: Uint32List, srcOffset?: number, srcLength?: number): void;
  uniform2uiv(location: WebGLUniformLocation | null, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniform3ui(location: WebGLUniformLocation | null, v0: number, v1: number, v2: number): void;
  uniform3uiv(location: WebGLUniformLocation | null, data: Uint32List, srcOffset?: number, srcLength?: number): void;
  uniform3uiv(location: WebGLUniformLocation | null, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniform4ui(location: WebGLUniformLocation | null, v0: number, v1: number, v2: number, v3: number): void;
  uniform4uiv(location: WebGLUniformLocation | null, data: Uint32List, srcOffset?: number, srcLength?: number): void;
  uniform4uiv(location: WebGLUniformLocation | null, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniformBlockBinding(program: WebGLProgram, uniformBlockIndex: number, uniformBlockBinding: number): void;
  uniformMatrix2x3fv(location: WebGLUniformLocation | null, transpose: boolean, data: Float32List, srcOffset?: number, srcLength?: number): void;
  uniformMatrix2x3fv(location: WebGLUniformLocation | null, transpose: boolean, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniformMatrix2x4fv(location: WebGLUniformLocation | null, transpose: boolean, data: Float32List, srcOffset?: number, srcLength?: number): void;
  uniformMatrix2x4fv(location: WebGLUniformLocation | null, transpose: boolean, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniformMatrix3x2fv(location: WebGLUniformLocation | null, transpose: boolean, data: Float32List, srcOffset?: number, srcLength?: number): void;
  uniformMatrix3x2fv(location: WebGLUniformLocation | null, transpose: boolean, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniformMatrix3x4fv(location: WebGLUniformLocation | null, transpose: boolean, data: Float32List, srcOffset?: number, srcLength?: number): void;
  uniformMatrix3x4fv(location: WebGLUniformLocation | null, transpose: boolean, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniformMatrix4x2fv(location: WebGLUniformLocation | null, transpose: boolean, data: Float32List, srcOffset?: number, srcLength?: number): void;
  uniformMatrix4x2fv(location: WebGLUniformLocation | null, transpose: boolean, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniformMatrix4x3fv(location: WebGLUniformLocation | null, transpose: boolean, data: Float32List, srcOffset?: number, srcLength?: number): void;
  uniformMatrix4x3fv(location: WebGLUniformLocation | null, transpose: boolean, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  vertexAttribDivisor(index: number, divisor: number): void;
  vertexAttribI4i(index: number, x: number, y: number, z: number, w: number): void;
  vertexAttribI4iv(index: number, values: Int32List): void;
  vertexAttribI4iv(index: number, values: Iterable<number>): void;
  vertexAttribI4ui(index: number, x: number, y: number, z: number, w: number): void;
  vertexAttribI4uiv(index: number, values: Uint32List): void;
  vertexAttribI4uiv(index: number, values: Iterable<number>): void;
  vertexAttribIPointer(index: number, size: number, type: number, stride: number, offset: number): void;
  waitSync(sync: WebGLSync, flags: number, timeout: number): void;
  bufferData(target: number, size: number, usage: number): void;
  bufferData(target: number, srcData: ArrayBufferView | ArrayBuffer | null, usage: number): void;
  bufferData(target: number, srcData: ArrayBufferView, usage: number, srcOffset: number, length?: number): void;
  bufferData(target: number, data: ArrayBufferView | ArrayBuffer | null, usage: number): void;
  bufferSubData(target: number, dstByteOffset: number, srcData: ArrayBufferView | ArrayBuffer): void;
  bufferSubData(target: number, dstByteOffset: number, srcData: ArrayBufferView, srcOffset: number, length?: number): void;
  bufferSubData(target: number, offset: number, data: ArrayBufferView | ArrayBuffer): void;
  compressedTexImage2D(target: number, level: number, internalformat: number, width: number, height: number, border: number, imageSize: number, offset: number): void;
  compressedTexImage2D(target: number, level: number, internalformat: number, width: number, height: number, border: number, srcData: ArrayBufferView, srcOffset?: number, srcLengthOverride?: number): void;
  compressedTexImage2D(target: number, level: number, internalformat: number, width: number, height: number, border: number, data: ArrayBufferView): void;
  compressedTexSubImage2D(target: number, level: number, xoffset: number, yoffset: number, width: number, height: number, format: number, imageSize: number, offset: number): void;
  compressedTexSubImage2D(target: number, level: number, xoffset: number, yoffset: number, width: number, height: number, format: number, srcData: ArrayBufferView, srcOffset?: number, srcLengthOverride?: number): void;
  compressedTexSubImage2D(target: number, level: number, xoffset: number, yoffset: number, width: number, height: number, format: number, data: ArrayBufferView): void;
  readPixels(x: number, y: number, width: number, height: number, format: number, type: number, dstData: ArrayBufferView | null): void;
  readPixels(x: number, y: number, width: number, height: number, format: number, type: number, offset: number): void;
  readPixels(x: number, y: number, width: number, height: number, format: number, type: number, dstData: ArrayBufferView, dstOffset: number): void;
  readPixels(x: number, y: number, width: number, height: number, format: number, type: number, pixels: ArrayBufferView | null): void;
  texImage2D(target: number, level: number, internalformat: number, width: number, height: number, border: number, format: number, type: number, pixels: ArrayBufferView | null): void;
  texImage2D(target: number, level: number, internalformat: number, format: number, type: number, source: TextureSource): void;
  texImage2D(target: number, level: number, internalformat: number, width: number, height: number, border: number, format: number, type: number, pboOffset: number): void;
  texImage2D(target: number, level: number, internalformat: number, width: number, height: number, border: number, format: number, type: number, source: TextureSource): void;
  texImage2D(target: number, level: number, internalformat: number, width: number, height: number, border: number, format: number, type: number, srcData: ArrayBufferView, srcOffset: number): void;
  texSubImage2D(target: number, level: number, xoffset: number, yoffset: number, width: number, height: number, format: number, type: number, pixels: ArrayBufferView | null): void;
  texSubImage2D(target: number, level: number, xoffset: number, yoffset: number, format: number, type: number, source: TextureSource): void;
  texSubImage2D(target: number, level: number, xoffset: number, yoffset: number, width: number, height: number, format: number, type: number, pboOffset: number): void;
  texSubImage2D(target: number, level: number, xoffset: number, yoffset: number, width: number, height: number, format: number, type: number, source: TextureSource): void;
  texSubImage2D(target: number, level: number, xoffset: number, yoffset: number, width: number, height: number, format: number, type: number, srcData: ArrayBufferView, srcOffset: number): void;
  uniform1fv(location: WebGLUniformLocation | null, data: Float32List, srcOffset?: number, srcLength?: number): void;
  uniform1fv(location: WebGLUniformLocation | null, v: Float32List): void;
  uniform1fv(location: WebGLUniformLocation | null, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniform1fv(location: WebGLUniformLocation | null, v: Iterable<number>): void;
  uniform1iv(location: WebGLUniformLocation | null, data: Int32List, srcOffset?: number, srcLength?: number): void;
  uniform1iv(location: WebGLUniformLocation | null, v: Int32List): void;
  uniform1iv(location: WebGLUniformLocation | null, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniform1iv(location: WebGLUniformLocation | null, v: Iterable<number>): void;
  uniform2fv(location: WebGLUniformLocation | null, data: Float32List, srcOffset?: number, srcLength?: number): void;
  uniform2fv(location: WebGLUniformLocation | null, v: Float32List): void;
  uniform2fv(location: WebGLUniformLocation | null, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniform2fv(location: WebGLUniformLocation | null, v: Iterable<number>): void;
  uniform2iv(location: WebGLUniformLocation | null, data: Int32List, srcOffset?: number, srcLength?: number): void;
  uniform2iv(location: WebGLUniformLocation | null, v: Int32List): void;
  uniform2iv(location: WebGLUniformLocation | null, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniform2iv(location: WebGLUniformLocation | null, v: Iterable<number>): void;
  uniform3fv(location: WebGLUniformLocation | null, data: Float32List, srcOffset?: number, srcLength?: number): void;
  uniform3fv(location: WebGLUniformLocation | null, v: Float32List): void;
  uniform3fv(location: WebGLUniformLocation | null, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniform3fv(location: WebGLUniformLocation | null, v: Iterable<number>): void;
  uniform3iv(location: WebGLUniformLocation | null, data: Int32List, srcOffset?: number, srcLength?: number): void;
  uniform3iv(location: WebGLUniformLocation | null, v: Int32List): void;
  uniform3iv(location: WebGLUniformLocation | null, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniform3iv(location: WebGLUniformLocation | null, v: Iterable<number>): void;
  uniform4fv(location: WebGLUniformLocation | null, data: Float32List, srcOffset?: number, srcLength?: number): void;
  uniform4fv(location: WebGLUniformLocation | null, v: Float32List): void;
  uniform4fv(location: WebGLUniformLocation | null, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniform4fv(location: WebGLUniformLocation | null, v: Iterable<number>): void;
  uniform4iv(location: WebGLUniformLocation | null, data: Int32List, srcOffset?: number, srcLength?: number): void;
  uniform4iv(location: WebGLUniformLocation | null, v: Int32List): void;
  uniform4iv(location: WebGLUniformLocation | null, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniform4iv(location: WebGLUniformLocation | null, v: Iterable<number>): void;
  uniformMatrix2fv(location: WebGLUniformLocation | null, transpose: boolean, data: Float32List, srcOffset?: number, srcLength?: number): void;
  uniformMatrix2fv(location: WebGLUniformLocation | null, transpose: boolean, value: Float32List): void;
  uniformMatrix2fv(location: WebGLUniformLocation | null, transpose: boolean, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniformMatrix2fv(location: WebGLUniformLocation | null, transpose: boolean, value: Iterable<number>): void;
  uniformMatrix3fv(location: WebGLUniformLocation | null, transpose: boolean, data: Float32List, srcOffset?: number, srcLength?: number): void;
  uniformMatrix3fv(location: WebGLUniformLocation | null, transpose: boolean, value: Float32List): void;
  uniformMatrix3fv(location: WebGLUniformLocation | null, transpose: boolean, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniformMatrix3fv(location: WebGLUniformLocation | null, transpose: boolean, value: Iterable<number>): void;
  uniformMatrix4fv(location: WebGLUniformLocation | null, transpose: boolean, data: Float32List, srcOffset?: number, srcLength?: number): void;
  uniformMatrix4fv(location: WebGLUniformLocation | null, transpose: boolean, value: Float32List): void;
  uniformMatrix4fv(location: WebGLUniformLocation | null, transpose: boolean, data: Iterable<number>, srcOffset?: number, srcLength?: number): void;
  uniformMatrix4fv(location: WebGLUniformLocation | null, transpose: boolean, value: Iterable<number>): void;
  activeTexture(texture: number): void;
  attachShader(program: WebGLProgram, shader: WebGLShader): void;
  bindAttribLocation(program: WebGLProgram, index: number, name: string): void;
  bindBuffer(target: number, buffer: WebGLBuffer | null): void;
  bindFramebuffer(target: number, framebuffer: WebGLFramebuffer | null): void;
  bindRenderbuffer(target: number, renderbuffer: WebGLRenderbuffer | null): void;
  bindTexture(target: number, texture: WebGLTexture | null): void;
  blendColor(red: number, green: number, blue: number, alpha: number): void;
  blendEquation(mode: number): void;
  blendEquationSeparate(modeRGB: number, modeAlpha: number): void;
  blendFunc(sfactor: number, dfactor: number): void;
  blendFuncSeparate(srcRGB: number, dstRGB: number, srcAlpha: number, dstAlpha: number): void;
  checkFramebufferStatus(target: number): number;
  clear(mask: number): void;
  clearColor(red: number, green: number, blue: number, alpha: number): void;
  clearDepth(depth: number): void;
  clearStencil(s: number): void;
  colorMask(red: boolean, green: boolean, blue: boolean, alpha: boolean): void;
  compileShader(shader: WebGLShader): void;
  copyTexImage2D(target: number, level: number, internalformat: number, x: number, y: number, width: number, height: number, border: number): void;
  copyTexSubImage2D(target: number, level: number, xoffset: number, yoffset: number, x: number, y: number, width: number, height: number): void;
  createBuffer(): WebGLBuffer;
  createFramebuffer(): WebGLFramebuffer;
  createProgram(): WebGLProgram;
  createRenderbuffer(): WebGLRenderbuffer;
  createShader(type: number): WebGLShader | null;
  createTexture(): WebGLTexture;
  cullFace(mode: number): void;
  deleteBuffer(buffer: WebGLBuffer | null): void;
  deleteFramebuffer(framebuffer: WebGLFramebuffer | null): void;
  deleteProgram(program: WebGLProgram | null): void;
  deleteRenderbuffer(renderbuffer: WebGLRenderbuffer | null): void;
  deleteShader(shader: WebGLShader | null): void;
  deleteTexture(texture: WebGLTexture | null): void;
  depthFunc(func: number): void;
  depthMask(flag: boolean): void;
  depthRange(zNear: number, zFar: number): void;
  detachShader(program: WebGLProgram, shader: WebGLShader): void;
  disable(cap: number): void;
  disableVertexAttribArray(index: number): void;
  drawArrays(mode: number, first: number, count: number): void;
  drawElements(mode: number, count: number, type: number, offset: number): void;
  enable(cap: number): void;
  enableVertexAttribArray(index: number): void;
  finish(): void;
  flush(): void;
  framebufferRenderbuffer(target: number, attachment: number, renderbuffertarget: number, renderbuffer: WebGLRenderbuffer | null): void;
  framebufferTexture2D(target: number, attachment: number, textarget: number, texture: WebGLTexture | null, level: number): void;
  frontFace(mode: number): void;
  generateMipmap(target: number): void;
  getActiveAttrib(program: WebGLProgram, index: number): WebGLActiveInfo | null;
  getActiveUniform(program: WebGLProgram, index: number): WebGLActiveInfo | null;
  getAttachedShaders(program: WebGLProgram): WebGLShader[] | null;
  getAttribLocation(program: WebGLProgram, name: string): number;
  getBufferParameter(target: number, pname: number): any;
  getError(): number;
  getFramebufferAttachmentParameter(target: number, attachment: number, pname: number): any;
  getParameter(pname: number): any;
  getProgramInfoLog(program: WebGLProgram): string | null;
  getProgramParameter(program: WebGLProgram, pname: number): any;
  getRenderbufferParameter(target: number, pname: number): any;
  getShaderInfoLog(shader: WebGLShader): string | null;
  getShaderParameter(shader: WebGLShader, pname: number): any;
  getShaderPrecisionFormat(shadertype: number, precisiontype: number): WebGLShaderPrecisionFormat | null;
  getShaderSource(shader: WebGLShader): string | null;
  getSupportedExtensions(): string[] | null;
  getTexParameter(target: number, pname: number): any;
  getUniform(program: WebGLProgram, location: WebGLUniformLocation): any;
  getUniformLocation(program: WebGLProgram, name: string): WebGLUniformLocation | null;
  getVertexAttrib(index: number, pname: number): any;
  getVertexAttribOffset(index: number, pname: number): number;
  hint(target: number, mode: number): void;
  isBuffer(buffer: WebGLBuffer | null): boolean;
  isContextLost(): boolean;
  isEnabled(cap: number): boolean;
  isFramebuffer(framebuffer: WebGLFramebuffer | null): boolean;
  isProgram(program: WebGLProgram | null): boolean;
  isRenderbuffer(renderbuffer: WebGLRenderbuffer | null): boolean;
  isShader(shader: WebGLShader | null): boolean;
  isTexture(texture: WebGLTexture | null): boolean;
  lineWidth(width: number): void;
  linkProgram(program: WebGLProgram): void;
  pixelStorei(pname: number, param: number | boolean): void;
  polygonOffset(factor: number, units: number): void;
  renderbufferStorage(target: number, internalformat: number, width: number, height: number): void;
  sampleCoverage(value: number, invert: boolean): void;
  scissor(x: number, y: number, width: number, height: number): void;
  shaderSource(shader: WebGLShader, source: string): void;
  stencilFunc(func: number, ref: number, mask: number): void;
  stencilFuncSeparate(face: number, func: number, ref: number, mask: number): void;
  stencilMask(mask: number): void;
  stencilMaskSeparate(face: number, mask: number): void;
  stencilOp(fail: number, zfail: number, zpass: number): void;
  stencilOpSeparate(face: number, fail: number, zfail: number, zpass: number): void;
  texParameterf(target: number, pname: number, param: number): void;
  texParameteri(target: number, pname: number, param: number): void;
  uniform1f(location: WebGLUniformLocation | null, x: number): void;
  uniform1i(location: WebGLUniformLocation | null, x: number): void;
  uniform2f(location: WebGLUniformLocation | null, x: number, y: number): void;
  uniform2i(location: WebGLUniformLocation | null, x: number, y: number): void;
  uniform3f(location: WebGLUniformLocation | null, x: number, y: number, z: number): void;
  uniform3i(location: WebGLUniformLocation | null, x: number, y: number, z: number): void;
  uniform4f(location: WebGLUniformLocation | null, x: number, y: number, z: number, w: number): void;
  uniform4i(location: WebGLUniformLocation | null, x: number, y: number, z: number, w: number): void;
  useProgram(program: WebGLProgram | null): void;
  validateProgram(program: WebGLProgram): void;
  vertexAttrib1f(index: number, x: number): void;
  vertexAttrib1fv(index: number, values: Float32List): void;
  vertexAttrib1fv(index: number, values: Iterable<number>): void;
  vertexAttrib2f(index: number, x: number, y: number): void;
  vertexAttrib2fv(index: number, values: Float32List): void;
  vertexAttrib2fv(index: number, values: Iterable<number>): void;
  vertexAttrib3f(index: number, x: number, y: number, z: number): void;
  vertexAttrib3fv(index: number, values: Float32List): void;
  vertexAttrib3fv(index: number, values: Iterable<number>): void;
  vertexAttrib4f(index: number, x: number, y: number, z: number, w: number): void;
  vertexAttrib4fv(index: number, values: Float32List): void;
  vertexAttrib4fv(index: number, values: Iterable<number>): void;
  vertexAttribPointer(index: number, size: number, type: number, normalized: boolean, stride: number, offset: number): void;
  viewport(x: number, y: number, width: number, height: number): void;
}

export type WebGLRenderingContext = WebGL2RenderingContext;

/** What a texture is filled from, when the source is not numbers: RGBA, a byte each, the first row on top, colours not multiplied by their alpha. */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** A picture or a canvas that can say its pixels; null while it has none. */
export interface PixelSource {
  readPixels(): Pixels | null;
}
