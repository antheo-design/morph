/**
 * GLSL (WebGL 1 and 2 fragment shaders) to SkSL, the shading language of @shopify/react-native-skia's
 * RuntimeEffect. Works on tokens, so identifiers that merely contain a type name are never touched.
 */

export interface SkslUniform {
  name: string;
  type: string;
}

export interface SkslDiagnostic {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
}

export interface SkslResult {
  sksl: string;
  uniforms: SkslUniform[];
  /** the shader has a main(): a complete effect, not a library of helper functions */
  hasMain: boolean;
  diagnostics: SkslDiagnostic[];
}

type Token = { kind: 'id' | 'num' | 'punct' | 'ws' | 'comment' | 'pp'; text: string };

const TYPES: Record<string, string> = {
  vec2: 'float2', vec3: 'float3', vec4: 'float4',
  ivec2: 'int2', ivec3: 'int3', ivec4: 'int4',
  bvec2: 'bool2', bvec3: 'bool3', bvec4: 'bool4',
  mat2: 'float2x2', mat3: 'float3x3', mat4: 'float4x4',
  sampler2D: 'shader',
};

/** GLSL features a Skia runtime effect does not have. */
const UNSUPPORTED: Record<string, string> = {
  dFdx: 'screen-space derivatives (dFdx)',
  dFdy: 'screen-space derivatives (dFdy)',
  fwidth: 'screen-space derivatives (fwidth)',
  texture2DLod: 'explicit texture LOD',
  textureLod: 'explicit texture LOD',
  texelFetch: 'texelFetch',
  gl_FragData: 'multiple render targets (gl_FragData)',
  gl_PointCoord: 'point sprites (gl_PointCoord)',
  gl_FrontFacing: 'gl_FrontFacing',
};

export function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let lineStart = true;
  while (i < src.length) {
    const c = src[i] ?? '';
    if (c === '\n') {
      tokens.push({ kind: 'ws', text: c });
      i++;
      lineStart = true;
      continue;
    }
    if (/\s/.test(c)) {
      let j = i;
      while (j < src.length && /[^\S\n]/.test(src[j] ?? '')) j++;
      tokens.push({ kind: 'ws', text: src.slice(i, j) });
      i = j;
      continue;
    }
    if (c === '#' && lineStart) {
      let j = i;
      while (j < src.length && src[j] !== '\n') j++;
      tokens.push({ kind: 'pp', text: src.slice(i, j) });
      i = j;
      continue;
    }
    lineStart = false;
    if (c === '/' && src[i + 1] === '/') {
      let j = i;
      while (j < src.length && src[j] !== '\n') j++;
      tokens.push({ kind: 'comment', text: src.slice(i, j) });
      i = j;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const j = end === -1 ? src.length : end + 2;
      tokens.push({ kind: 'comment', text: src.slice(i, j) });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < src.length && /[\w]/.test(src[j] ?? '')) j++;
      tokens.push({ kind: 'id', text: src.slice(i, j) });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let j = i;
      while (j < src.length && /[0-9.eExXa-fA-FuU]/.test(src[j] ?? '')) {
        if ((src[j] === 'e' || src[j] === 'E') && (src[j + 1] === '-' || src[j + 1] === '+')) j++;
        j++;
      }
      tokens.push({ kind: 'num', text: src.slice(i, j) });
      i = j;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/='].includes(two)) {
      tokens.push({ kind: 'punct', text: two });
      i += 2;
      continue;
    }
    tokens.push({ kind: 'punct', text: c });
    i++;
  }
  return tokens;
}

/** Index of the next token that is not whitespace or a comment, from `i` on (or tokens.length). */
function next(tokens: Token[], i: number): number {
  let j = i;
  while (j < tokens.length && (tokens[j]?.kind === 'ws' || tokens[j]?.kind === 'comment')) j++;
  return j;
}

function prev(tokens: Token[], i: number): number {
  let j = i;
  while (j >= 0 && (tokens[j]?.kind === 'ws' || tokens[j]?.kind === 'comment')) j--;
  return j;
}

/** Translates a GLSL fragment shader (or a library of GLSL functions) to SkSL. */
export function glslToSksl(glsl: string): SkslResult {
  const diagnostics: SkslDiagnostic[] = [];
  const uniforms: SkslUniform[] = [];
  const varyings = new Set<string>();
  const defines = new Map<string, Token[]>();
  let tokens = tokenize(glsl);

  // preprocessor: drop #version/#extension, inline object-like #defines, refuse function-like ones
  tokens = tokens.flatMap((tok) => {
    if (tok.kind !== 'pp') return [tok];
    const m = tok.text.match(/^#\s*(\w+)\s*(.*)$/);
    const directive = m?.[1] ?? '';
    const rest = m?.[2] ?? '';
    if (directive === 'version' || directive === 'extension') return [];
    if (directive === 'define') {
      const d = rest.match(/^(\w+)(\(?)\s*(.*)$/);
      if (d && !d[2]) {
        defines.set(d[1] ?? '', tokenize(d[3] ?? ''));
        return [];
      }
      diagnostics.push({ code: 'sksl-macro', severity: 'error', message: `Function-like macro ${d?.[1] ?? ''} has no SkSL form (SkSL has no preprocessor macros).` });
      return [];
    }
    if (directive === 'ifdef' || directive === 'ifndef' || directive === 'if' || directive === 'else' || directive === 'endif' || directive === 'elif' || directive === 'undef') {
      diagnostics.push({ code: 'sksl-preprocessor', severity: 'error', message: `#${directive} has no SkSL form; resolve it before translating.` });
      return [];
    }
    return [tok];
  });
  if (defines.size) {
    tokens = tokens.flatMap((tok) => (tok.kind === 'id' && defines.has(tok.text) ? (defines.get(tok.text) ?? []) : [tok]));
    diagnostics.push({ code: 'sksl-define', severity: 'info', message: `Inlined ${defines.size} #define constant(s).` });
  }

  // declarations: precision (dropped), uniform, varying/in (removed), out vec4 (the output colour)
  const out: Token[] = [];
  let outputName = 'gl_FragColor';
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok) continue;
    const atStatementStart = (() => {
      const p = prev(out, out.length - 1);
      return p < 0 || [';', '}', '{'].includes(out[p]?.text ?? '');
    })();
    if (tok.kind === 'id' && atStatementStart && (tok.text === 'precision' || tok.text === 'varying' || tok.text === 'attribute' || ((tok.text === 'in' || tok.text === 'out') && tokens[next(tokens, i + 1)]?.kind === 'id'))) {
      let j = i;
      const words: string[] = [];
      while (j < tokens.length && tokens[j]?.text !== ';') {
        const w = tokens[j];
        if (w?.kind === 'id') words.push(w.text);
        j++;
      }
      const name = words[words.length - 1] ?? '';
      if (tok.text === 'varying' || tok.text === 'in') varyings.add(name);
      if (tok.text === 'out') outputName = name;
      i = j;
      while (tokens[i + 1]?.kind === 'ws' && tokens[i + 1]?.text === '\n') i++;
      continue;
    }
    if (tok.kind === 'id' && tok.text === 'uniform' && atStatementStart) {
      const typeIdx = next(tokens, i + 1);
      let nameIdx = next(tokens, typeIdx + 1);
      if (['lowp', 'mediump', 'highp'].includes(tokens[typeIdx]?.text ?? '')) nameIdx = next(tokens, next(tokens, typeIdx + 1) + 1);
      const typeTok = ['lowp', 'mediump', 'highp'].includes(tokens[typeIdx]?.text ?? '') ? tokens[next(tokens, typeIdx + 1)] : tokens[typeIdx];
      const glslType = typeTok?.text ?? '';
      uniforms.push({ name: tokens[nameIdx]?.text ?? '', type: TYPES[glslType] ?? glslType });
      if (typeIdx !== next(tokens, i + 1) || ['lowp', 'mediump', 'highp'].includes(tokens[typeIdx]?.text ?? '')) {
        // drop the precision qualifier inside the uniform
        out.push(tok, { kind: 'ws', text: ' ' });
        i = next(tokens, typeIdx + 1) - 1;
        continue;
      }
    }
    if (tok.kind === 'id' && ['lowp', 'mediump', 'highp'].includes(tok.text)) {
      if (tokens[i + 1]?.kind === 'ws') i++;
      continue;
    }
    out.push(tok);
  }
  tokens = out;

  // types and names
  const resolution = uniforms.find((u) => u.type === 'float2' && /res/i.test(u.name))?.name;
  let needsResolution = false;
  for (const [i, tok] of tokens.entries()) {
    if (tok.kind !== 'id') continue;
    const before = tokens[prev(tokens, i - 1)];
    const isMember = before?.text === '.';
    if (!isMember && TYPES[tok.text]) tok.text = TYPES[tok.text] ?? tok.text;
    else if (!isMember && UNSUPPORTED[tok.text]) diagnostics.push({ code: 'sksl-unsupported', severity: 'error', message: `${UNSUPPORTED[tok.text]} is not available in Skia runtime effects.` });
    else if (!isMember && tok.text === 'gl_FragCoord') {
      tok.text = 'fragCoord';
      const dot = next(tokens, i + 1);
      const swizzle = tokens[next(tokens, dot + 1)]?.text ?? '';
      if (tokens[dot]?.text === '.' && /[zw]/.test(swizzle)) {
        diagnostics.push({ code: 'sksl-fragcoord', severity: 'error', message: `gl_FragCoord.${swizzle}: SkSL's fragCoord is a float2 (no depth or w).` });
      }
    } else if (!isMember && varyings.has(tok.text)) {
      tok.text = resolution ? `(fragCoord / ${resolution})` : '(fragCoord / resolution)';
      if (!resolution) needsResolution = true;
    } else if (!isMember && (tok.text === 'texture2D' || tok.text === 'texture')) {
      // tex.eval(coord): SkSL samples a child shader in its own pixel coordinates
      const open = next(tokens, i + 1);
      const samplerIdx = next(tokens, open + 1);
      const comma = next(tokens, samplerIdx + 1);
      const sampler = tokens[samplerIdx];
      if (tokens[open]?.text === '(' && sampler?.kind === 'id' && tokens[comma]?.text === ',') {
        const samplerName = sampler.text;
        tok.text = `${samplerName}.eval`;
        // keep the '(' and drop the sampler, the comma and the space after it
        const afterComma = next(tokens, comma + 1);
        for (let k = open + 1; k < afterComma; k++) {
          const t2 = tokens[k];
          if (t2) t2.text = '';
        }
        diagnostics.push({ code: 'sksl-texture', severity: 'warning', message: `${samplerName}.eval() samples in pixel coordinates, not 0..1 UVs; scale the coordinate by the image size.` });
      }
    } else if (!isMember && tok.text === 'discard') {
      tok.text = 'return half4(0.0)';
      diagnostics.push({ code: 'sksl-discard', severity: 'warning', message: 'discard becomes a transparent return (Skia runtime effects cannot discard).' });
    }
  }
  if (varyings.size) diagnostics.push({ code: 'sksl-varying', severity: 'warning', message: `Varying(s) ${[...varyings].join(', ')} become fragCoord / ${resolution ?? 'resolution'} (SkSL has no vertex stage).` });

  // main(): signature and output colour
  let hasMain = false;
  for (let i = 0; i < tokens.length; i++) {
    const t0 = tokens[i];
    const nameIdx = next(tokens, i + 1);
    if (t0?.text !== 'void' || tokens[nameIdx]?.text !== 'main') continue;
    const open = next(tokens, nameIdx + 1);
    if (tokens[open]?.text !== '(') continue;
    let close = open + 1;
    while (close < tokens.length && tokens[close]?.text !== ')') close++;
    const braceIdx = next(tokens, close + 1);
    if (tokens[braceIdx]?.text !== '{') continue;
    hasMain = true;
    let depth = 0;
    let end = braceIdx;
    for (let k = braceIdx; k < tokens.length; k++) {
      if (tokens[k]?.text === '{') depth++;
      if (tokens[k]?.text === '}') depth--;
      if (depth === 0) {
        end = k;
        break;
      }
    }
    t0.text = 'half4';
    for (let k = open + 1; k < close; k++) {
      const t2 = tokens[k];
      if (t2) t2.text = '';
    }
    const openTok = tokens[open];
    if (openTok) openTok.text = '(float2 fragCoord';
    const body = tokens.slice(braceIdx + 1, end);
    const assigns: number[] = [];
    body.forEach((tok, k) => {
      if (tok.text === outputName && body[next(body, k + 1)]?.text === '=') assigns.push(k);
    });
    const lastStatementStart = (() => {
      // the start of the final statement of main: after the last ';' or '}' at depth 0 before the closing ';'
      const lastSemi = prev(body, body.length - 1);
      if (body[lastSemi]?.text !== ';') return -1;
      let d = 0;
      for (let k = lastSemi - 1; k >= 0; k--) {
        const txt = body[k]?.text;
        if (txt === ')' || txt === ']') d++;
        if (txt === '(' || txt === '[') d--;
        if (d === 0 && (txt === ';' || txt === '}' || txt === '{')) return next(body, k + 1);
      }
      return next(body, 0);
    })();
    let newBody: Token[];
    const single = assigns.length === 1 && assigns[0] === lastStatementStart;
    if (single) {
      const k = assigns[0] ?? 0;
      const eq = next(body, k + 1);
      const semi = prev(body, body.length - 1);
      const expr = body.slice(next(body, eq + 1), semi);
      newBody = [...body.slice(0, k), { kind: 'id', text: 'return half4(' }, ...expr, { kind: 'punct', text: ');' }, ...body.slice(semi + 1)];
    } else {
      const outVar = 'fragColorOut';
      newBody = body.map((tok) => (tok.text === outputName ? { ...tok, text: outVar } : tok));
      // every bare `return;` hands back the colour so far
      for (let k = 0; k < newBody.length; k++) {
        if (newBody[k]?.text === 'return' && newBody[next(newBody, k + 1)]?.text === ';') {
          const tk = newBody[k];
          if (tk) tk.text = `return half4(${outVar})`;
        }
      }
      newBody = [{ kind: 'ws', text: '\n  ' }, { kind: 'id', text: `float4 ${outVar} = float4(0.0);` }, ...newBody, { kind: 'id', text: `  return half4(${outVar});\n` }];
      if (!assigns.length) diagnostics.push({ code: 'sksl-no-output', severity: 'warning', message: 'main() never writes the output colour; it returns transparent black.' });
    }
    tokens = [...tokens.slice(0, braceIdx + 1), ...newBody, ...tokens.slice(end)];
    break;
  }
  if (!hasMain) diagnostics.push({ code: 'sksl-library', severity: 'info', message: 'No main(): translated as a library of SkSL functions.' });
  for (const [i, tok] of tokens.entries()) {
    if (tok.text === 'gl_FragColor' || (tok.text === outputName && outputName !== 'gl_FragColor' && hasMain && tokens[prev(tokens, i - 1)]?.text !== '.')) {
      if (tok.text === 'gl_FragColor') diagnostics.push({ code: 'sksl-fragcolor', severity: 'error', message: 'gl_FragColor is written outside main(); SkSL returns the colour from main.' });
      break;
    }
  }
  let sksl = tokens.map((tok) => tok.text).join('');
  if (needsResolution) {
    sksl = `uniform float2 resolution;\n${sksl}`;
    uniforms.push({ name: 'resolution', type: 'float2' });
  }
  sksl = sksl.replace(/\n{3,}/g, '\n\n').replace(/^\s*\n/, '');
  return { sksl, uniforms, hasMain, diagnostics };
}

/** Whether a string looks like GLSL source (a shader or a function library). */
export function looksLikeGlsl(src: string): boolean {
  return /gl_FragColor|gl_FragCoord|\bvoid\s+main\s*\(|precision\s+(high|medium|low)p\b|\bvec[234]\s*\(|\buniform\s+(float|vec[234]|sampler2D|mat[234])\b/.test(src);
}
