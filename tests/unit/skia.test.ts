import { test } from 'node:test';
import assert from 'node:assert/strict';
import { glslToSksl, looksLikeGlsl } from '../../src/targets/react-native/skia.js';

const SHADER = `#version 100
precision mediump float;
uniform vec2 u_resolution;
uniform float u_time;
uniform mat3 u_m;
varying vec2 vUv;
#define TAU 6.28318
vec3 tint(float t) { return 0.5 + 0.5 * cos(TAU * (t + vec3(0.0, 0.33, 0.67))); }
void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  float myvec2 = uv.x;
  ivec2 cell = ivec2(uv * 8.0);
  gl_FragColor = vec4(tint(uv.x + u_time) * vUv.y, 1.0);
}`;

test('precision and #version are stripped, vecN → floatN, gl_FragColor → return half4', () => {
  const r = glslToSksl(SHADER);
  assert.doesNotMatch(r.sksl, /precision|#version|#define/);
  assert.match(r.sksl, /uniform float2 u_resolution;/);
  assert.match(r.sksl, /uniform float u_time;/);
  assert.match(r.sksl, /uniform float3x3 u_m;/);
  assert.match(r.sksl, /float3 tint\(float t\)/);
  assert.match(r.sksl, /half4 main\(float2 fragCoord\)/);
  assert.match(r.sksl, /float2 uv = fragCoord\.xy \/ u_resolution;/);
  assert.match(r.sksl, /int2 cell = int2\(uv \* 8\.0\);/);
  assert.match(r.sksl, /return half4\(float4\(tint\(uv\.x \+ u_time\) \* \(fragCoord \/ u_resolution\)\.y, 1\.0\)\);/);
  assert.match(r.sksl, /6\.28318/);
  // identifiers that only contain a type name are untouched
  assert.match(r.sksl, /float myvec2 = uv\.x;/);
  assert.doesNotMatch(r.sksl, /gl_Frag|varying|\bvec[234]\b/);
  assert.deepEqual(r.uniforms, [{ name: 'u_resolution', type: 'float2' }, { name: 'u_time', type: 'float' }, { name: 'u_m', type: 'float3x3' }]);
  assert.ok(r.hasMain);
  assert.ok(r.diagnostics.some((d) => d.code === 'sksl-varying'));
});

test('several writes to the output colour keep a local and return it at every exit', () => {
  const r = glslToSksl('precision highp float;\nuniform sampler2D tex;\nvoid main() {\n  vec4 c = texture2D(tex, gl_FragCoord.xy);\n  if (c.a < 0.1) { gl_FragColor = vec4(0.0); return; }\n  gl_FragColor = c;\n}');
  assert.match(r.sksl, /uniform shader tex;/);
  assert.match(r.sksl, /float4 c = tex\.eval\(fragCoord\.xy\);/);
  assert.match(r.sksl, /float4 fragColorOut = float4\(0\.0\);/);
  assert.match(r.sksl, /return half4\(fragColorOut\); \}/);
  assert.match(r.sksl, /return half4\(fragColorOut\);\s*}\s*$/);
  assert.deepEqual(r.uniforms, [{ name: 'tex', type: 'shader' }]);
  assert.ok(r.diagnostics.some((d) => d.code === 'sksl-texture'));
});

test('WebGL 2 out variables and unsupported features', () => {
  const r = glslToSksl('#version 300 es\nprecision highp float;\nout vec4 outColor;\nvoid main() { outColor = vec4(fwidth(gl_FragCoord.x)); }');
  assert.match(r.sksl, /return half4\(float4\(fwidth\(fragCoord\.x\)\)\);/);
  assert.doesNotMatch(r.sksl, /out vec4/);
  assert.ok(r.diagnostics.some((d) => d.code === 'sksl-unsupported' && d.severity === 'error'));
  const z = glslToSksl('void main() { gl_FragColor = vec4(gl_FragCoord.z); }');
  assert.ok(z.diagnostics.some((d) => d.code === 'sksl-fragcoord'));
});

test('a library of functions with no main translates types only', () => {
  const r = glslToSksl('vec2 rot(vec2 p, float a) { mat2 m = mat2(cos(a), -sin(a), sin(a), cos(a)); return m * p; }');
  assert.equal(r.hasMain, false);
  assert.match(r.sksl, /float2 rot\(float2 p, float a\) \{ float2x2 m = float2x2\(/);
  assert.ok(looksLikeGlsl(SHADER));
  assert.equal(looksLikeGlsl('const x = "hello";'), false);
});
