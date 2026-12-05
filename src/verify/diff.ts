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

export interface PixelDiff {
  diffPixels: number;
  totalPixels: number;
  match: number;
  /** the diff image (changed pixels in red) */
  png: Buffer;
}

/** Compares two same-size screenshots with pixelmatch at a threshold of 0.1 (anti-aliased pixels count as equal). */
export function compare(a: Buffer, b: Buffer, threshold = PIXEL_THRESHOLD): PixelDiff {
  if (threshold > PIXEL_THRESHOLD) throw new Error(`pixelmatch threshold ${threshold} is looser than the allowed ${PIXEL_THRESHOLD}`);
  const pa = decodePng(a);
  const pb = decodePng(b);
  if (pa.width !== pb.width || pa.height !== pb.height) {
    const total = Math.max(pa.width * pa.height, pb.width * pb.height);
    return { diffPixels: total, totalPixels: total, match: 0, png: a };
  }
  const out = new PNG({ width: pa.width, height: pa.height });
  const diffPixels = pixelmatch(pa.data, pb.data, out.data, pa.width, pa.height, { threshold, includeAA: false, alpha: 0.2 });
  const totalPixels = pa.width * pa.height;
  return { diffPixels, totalPixels, match: 1 - diffPixels / totalPixels, png: PNG.sync.write(out) };
}

/** Which pixels differ between two same-size images, by pixelmatch at the threshold (anti-aliased pixels count as equal). */
function differing(a: PNG, b: PNG, threshold: number): Uint8Array {
  const out = new PNG({ width: a.width, height: a.height });
  pixelmatch(a.data, b.data, out.data, a.width, a.height, { threshold, includeAA: false, diffMask: true });
  const mask = new Uint8Array(a.width * a.height);
  for (let i = 0; i < mask.length; i++) mask[i] = (out.data[i * 4 + 3] ?? 0) > 0 ? 1 : 0;
  return mask;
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
