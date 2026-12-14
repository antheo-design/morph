import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import type { StateComparison, StateShot, VerifyResult } from '../types.js';

/** pixelmatch's per-pixel colour tolerance (0..1). Verify never uses anything looser than 0.1. */
export const PIXEL_THRESHOLD = 0.1;

export function decodePng(buffer: Buffer): PNG {
  return PNG.sync.read(buffer);
}

/** The colour variance of an image: 0 means a single flat colour (a blank render). */
export function variance(png: PNG): number {
  const { data } = png;
  const n = data.length / 4;
  if (!n) return 0;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < data.length; i += 4) {
    const luma = 0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0);
    sum += luma;
    sumSq += luma * luma;
  }
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

/**
 * The largest patch of differing pixels: pixels that differ and lie within 2 px of one another (so the strokes of one
 * icon or the glyphs of one word make one patch), with its box. Rendering noise between frameworks is scattered: single
 * pixels along edges, a glyph run shifted by a fraction of a pixel. A wrong icon, a wrong digit or a missing badge is a
 * dense patch, which a whole-page score of 99% cannot see when it is small.
 */
export interface DiffCluster {
  /** differing pixels in the patch */
  pixels: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PixelDiff {
  diffPixels: number;
  totalPixels: number;
  match: number;
  /** the diff image (changed pixels in red) */
  png: Buffer;
  /** the largest patch of differing pixels; null when no pixel differs */
  cluster: DiffCluster | null;
  /** which pixels differ (1 per pixel, row by row); null when none does, or when the shots' sizes differ */
  mask: Uint8Array | null;
}

/** The pixels within this many pixels of a differing pixel (in both directions) belong to its patch. */
const CLUSTER_REACH = 2;

/** The largest patch of set pixels in a mask, joining pixels within CLUSTER_REACH of each other. */
export function largestCluster(mask: Uint8Array, width: number, height: number): DiffCluster | null {
  const seen = new Uint8Array(mask.length);
  const stack: number[] = [];
  let best: DiffCluster | null = null;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    seen[start] = 1;
    stack.push(start);
    let pixels = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    while (stack.length) {
      const i = stack.pop() as number;
      const x = i % width;
      const y = (i - x) / width;
      pixels++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let dy = -CLUSTER_REACH; dy <= CLUSTER_REACH; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -CLUSTER_REACH; dx <= CLUSTER_REACH; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const j = ny * width + nx;
          if (mask[j] && !seen[j]) {
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
    }
    if (!best || pixels > best.pixels) best = { pixels, x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  }
  return best;
}

/** Compares two same-size screenshots with pixelmatch at a threshold of 0.1 (anti-aliased pixels count as equal). */
export function compare(a: Buffer, b: Buffer, threshold = PIXEL_THRESHOLD): PixelDiff {
  if (threshold > PIXEL_THRESHOLD) throw new Error(`pixelmatch threshold ${threshold} is looser than the allowed ${PIXEL_THRESHOLD}`);
  const pa = decodePng(a);
  const pb = decodePng(b);
  if (pa.width !== pb.width || pa.height !== pb.height) {
    const total = Math.max(pa.width * pa.height, pb.width * pb.height);
    return { diffPixels: total, totalPixels: total, match: 0, png: a, mask: null, cluster: { pixels: total, x: 0, y: 0, width: Math.max(pa.width, pb.width), height: Math.max(pa.height, pb.height) } };
  }
  const out = new PNG({ width: pa.width, height: pa.height });
  const diffPixels = pixelmatch(pa.data, pb.data, out.data, pa.width, pa.height, { threshold, includeAA: false, alpha: 0.2 });
  const totalPixels = pa.width * pa.height;
  // which pixels differ, read off the diff image (pixelmatch paints them pure red, equal pixels grey and anti-aliased ones
  // yellow), only when something differs (most comparisons are exact)
  let mask: Uint8Array | null = null;
  if (diffPixels) {
    mask = new Uint8Array(totalPixels);
    const o = out.data;
    for (let i = 0; i < totalPixels; i++) mask[i] = o[i * 4] === 255 && o[i * 4 + 1] === 0 && o[i * 4 + 2] === 0 ? 1 : 0;
  }
  const cluster = mask ? largestCluster(mask, pa.width, pa.height) : null;
  return { diffPixels, totalPixels, match: 1 - diffPixels / totalPixels, png: PNG.sync.write(out), cluster, mask };
}

/** Which pixels differ between two same-size images, by pixelmatch at the threshold (anti-aliased pixels count as equal). */
function differing(a: PNG, b: PNG, threshold: number): Uint8Array {
  const out = new PNG({ width: a.width, height: a.height });
  pixelmatch(a.data, b.data, out.data, a.width, a.height, { threshold, includeAA: false, diffMask: true });
  const mask = new Uint8Array(a.width * a.height);
  for (let i = 0; i < mask.length; i++) mask[i] = (out.data[i * 4 + 3] ?? 0) > 0 ? 1 : 0;
  return mask;
}

/** A box of the page in screenshot pixels. */
export interface PixelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How far a box's content may sit from React's (in whole pixels, each way) and still be the same icon. */
export const BOX_SHIFT = 2;

/**
 * pixelmatch's colour distance (YIQ, each pixel blended over white by its alpha), against its threshold: whether two
 * pixels differ as pixelmatch would count them, without its anti-aliasing test (the shift below stands in for it).
 */
function pixelsDiffer(a: Uint8Array | Buffer, i: number, b: Uint8Array | Buffer, j: number, max: number): boolean {
  const blend = (c: number, alpha: number): number => 255 + ((c - 255) * alpha) / 255;
  const [ra, ga, ba] = [blend(a[i] ?? 0, a[i + 3] ?? 0), blend(a[i + 1] ?? 0, a[i + 3] ?? 0), blend(a[i + 2] ?? 0, a[i + 3] ?? 0)];
  const [rb, gb, bb] = [blend(b[j] ?? 0, b[j + 3] ?? 0), blend(b[j + 1] ?? 0, b[j + 3] ?? 0), blend(b[j + 2] ?? 0, b[j + 3] ?? 0)];
  const [dr, dg, db] = [ra - rb, ga - gb, ba - bb];
  const y = dr * 0.29889531 + dg * 0.58662247 + db * 0.11448223;
  const iq = dr * 0.59597799 - dg * 0.2741761 - db * 0.32180189;
  const q = dr * 0.21147017 - dg * 0.52261711 + db * 0.31114694;
  return 0.5053 * y * y + 0.299 * iq * iq + 0.1957 * q * q > max;
}

/**
 * For each box, the share of its pixels that differ between two same-size shots: the lower of pixelmatch's count in place
 * (its anti-aliasing test passes an icon drawn a fraction of a pixel off) and the best of every shift of the second shot
 * by up to BOX_SHIFT pixels each way (pixelmatch's colour distance at the threshold: the same icon a whole pixel off, a
 * layout a pixel apart, which the page's 99% allows). A wrong or missing icon changes a large share of its own box both
 * ways; text placed a fraction of a pixel off nearby is outside the box. Shots of different sizes: every box counts as
 * all different.
 */
export function boxDiff(a: Buffer, b: Buffer, boxes: readonly PixelBox[], diff?: Pick<PixelDiff, 'diffPixels' | 'mask'>, threshold = PIXEL_THRESHOLD): number[] {
  if (!boxes.length) return [];
  if (threshold > PIXEL_THRESHOLD) throw new Error(`pixelmatch threshold ${threshold} is looser than the allowed ${PIXEL_THRESHOLD}`);
  // the comparison compare already made of the two shots: when they match exactly, so does every icon
  if (diff?.diffPixels === 0) return boxes.map(() => 0);
  const [pa, pb] = [decodePng(a), decodePng(b)];
  if (pa.width !== pb.width || pa.height !== pb.height) return boxes.map(() => 1);
  const max = 35215 * threshold * threshold;
  const { width, height } = pa;
  // in place, pixelmatch's own mask (compare's, when given), whose anti-aliasing test passes the same icon drawn a
  // fraction of a pixel off (its edges blend differently, which no whole-pixel shift lines up)
  const inPlace = diff?.mask && diff.mask.length === width * height ? diff.mask : differing(pa, pb, threshold);
  return boxes.map((box) => {
    const x0 = Math.max(0, box.x);
    const y0 = Math.max(0, box.y);
    const x1 = Math.min(width, box.x + box.width);
    const y1 = Math.min(height, box.y + box.height);
    const area = (x1 - x0) * (y1 - y0);
    if (area <= 0) return 0;
    let best = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) best += inPlace[y * width + x] ?? 0;
    // the shifts are looked at only for an icon that differs in place by more than a twentieth (most match outright)
    if (best <= area * 0.05) return best / area;
    for (let dy = -BOX_SHIFT; dy <= BOX_SHIFT && best > 0; dy++) {
      for (let dx = -BOX_SHIFT; dx <= BOX_SHIFT && best > 0; dx++) {
        let n = 0;
        for (let y = y0; y < y1 && n < best; y++) {
          const sy = Math.min(height - 1, Math.max(0, y + dy));
          for (let x = x0; x < x1; x++) {
            const sx = Math.min(width - 1, Math.max(0, x + dx));
            if (pixelsDiffer(pa.data, (y * width + x) * 4, pb.data, (sy * width + sx) * 4, max)) n++;
          }
        }
        if (n < best) best = n;
      }
    }
    return best / area;
  });
}

export interface ChangedRegion {
  /** pixels the step changed in React (its shot before against its shot after) */
  changedPixels: number;
  /** of those, the share where the target's shot matches React's after the step (null when React changed nothing) */
  match: number | null;
}

/**
 * How far a target made the change a step made in React. A step usually changes a small part of the page (a switch's
 * knob, a tab's underline), so a whole-page score barely moves when a target ignores it: a dead click handler on a
 * switch still matches 99.5% of the viewport. This looks only at the pixels React changed and asks how many of them
 * the target got right, with the same pixelmatch threshold.
 */
export function changedRegion(before: Buffer, after: Buffer, other: Buffer, threshold = PIXEL_THRESHOLD): ChangedRegion {
  if (threshold > PIXEL_THRESHOLD) throw new Error(`pixelmatch threshold ${threshold} is looser than the allowed ${PIXEL_THRESHOLD}`);
  const [b, a, o] = [decodePng(before), decodePng(after), decodePng(other)];
  if (b.width !== a.width || b.height !== a.height) return { changedPixels: 0, match: null };
  const changed = differing(b, a, threshold);
  let changedPixels = 0;
  for (const c of changed) changedPixels += c;
  if (!changedPixels) return { changedPixels, match: null };
  if (o.width !== a.width || o.height !== a.height) return { changedPixels, match: 0 };
  const wrong = differing(a, o, threshold);
  let missed = 0;
  for (let i = 0; i < changed.length; i++) if (changed[i] && wrong[i]) missed++;
  return { changedPixels, match: 1 - missed / changedPixels };
}

function img(png: Buffer): string {
  return `<img src="data:image/png;base64,${png.toString('base64')}" alt="">`;
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** A self-contained HTML report: every state side by side (React, Vue, Svelte, and the diffs), with the scores. */
export function htmlReport(result: VerifyResult, diffs: Map<string, Buffer>): string {
  const shot = (state: string, framework: string): StateShot | undefined => result.shots.find((s) => s.state === state && s.framework === framework);
  const states = [...new Set(result.shots.map((s) => s.state))];
  const rows = states
    .map((state) => {
      const comps = result.comparisons.filter((c) => c.state === state);
      const cells = ['react', 'vue', 'svelte']
        .map((f) => {
          const s = shot(state, f);
          return s ? `<figure>${img(s.png)}<figcaption>${f}</figcaption></figure>` : '';
        })
        .join('');
      const diffCells = comps
        .map((c: StateComparison) => {
          const d = diffs.get(`${state}:${c.target}`);
          return d ? `<figure>${img(d)}<figcaption>diff ${c.target}: ${(c.match * 100).toFixed(2)}% (${c.diffPixels} px)</figcaption></figure>` : '';
        })
        .join('');
      const changed = comps[0]?.changedFromIdle;
      return `<section><h2>${esc(state)}${changed === null || changed === undefined ? '' : changed ? ' <small>changed from idle</small>' : ' <small class="bad">no visible change from idle</small>'}</h2><div class="row">${cells}${diffCells}</div></section>`;
    })
    .join('');
  // with steps: one section per step, React and every target after it, the diffs, the scores and any state mismatch
  const stepNames = [...new Set((result.steps ?? []).map((c) => c.step))];
  const stepRows = stepNames
    .map((step) => {
      const comps = (result.steps ?? []).filter((c) => c.step === step);
      const cells = ['react', 'vue', 'svelte', 'angular']
        .map((f) => {
          const s = result.stepShots?.find((x) => x.step === step && x.framework === f);
          return s ? `<figure>${img(s.png)}<figcaption>${f}</figcaption></figure>` : '';
        })
        .join('');
      const diffCells = comps
        .map((c) => {
          const d = diffs.get(`step:${c.index}:${c.target}`);
          const said = c.failure ? ` <span class="bad">${esc(c.failure)}</span>` : '';
          const state = c.state.length ? ` <span class="bad">state: ${esc(c.state.map((m) => `${m.fact} ${m.actual ?? 'missing'} (React ${m.react ?? 'missing'})`).join('; '))}</span>` : '';
          const region = c.changedMatch === null ? '' : ` (of what the step changed in React: ${(c.changedMatch * 100).toFixed(2)}%)`;
          return `<figure>${d ? img(d) : ''}<figcaption>diff ${c.target}: ${(c.match * 100).toFixed(2)}%${region}${said}${state}</figcaption></figure>`;
        })
        .join('');
      const changed = comps[0]?.changedInReact;
      return `<section><h2>step: ${esc(step)}${changed === undefined ? '' : changed ? ' <small>changed the React render</small>' : ' <small class="bad">no visible change in React</small>'}</h2><div class="row">${cells}${diffCells}</div></section>`;
    })
    .join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>antheo-morph verify: ${esc(result.exportName)}</title><style>
body{font:14px/1.4 system-ui,sans-serif;margin:24px;color:#18181b;background:#fafafa}h1{font-size:18px;margin:0 0 4px}h2{font-size:15px;margin:24px 0 8px}
.row{display:flex;flex-wrap:wrap;gap:12px}figure{margin:0;background:#fff;border-radius:8px;padding:8px;box-shadow:0 1px 2px #0001}figure img{display:block;max-width:360px;height:auto}
figcaption{font-size:12px;color:#52525b;margin-top:6px}small{font-weight:400;color:#16a34a}.bad{color:#dc2626}.meta{color:#52525b}
</style></head><body><h1>${esc(result.file)} · ${esc(result.exportName)}</h1><p class="meta">Lowest match ${(result.minMatch * 100).toFixed(2)}% · pixelmatch threshold ${PIXEL_THRESHOLD} · ${result.blocked.length} blocked request(s) · ${result.pageErrors.length} page error(s)</p>${rows}${stepRows}</body></html>`;
}
