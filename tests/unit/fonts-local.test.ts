import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, deflateSync } from 'node:zlib';
import { compile } from '../../src/index.js';
import { readFontMetrics } from '../../src/fonts/sfnt.js';
import { fallbackMetrics } from '../../src/fonts/fallback.js';
import { localFontShim } from '../../src/fonts/shim.js';
import type { EmittedFile, WebTarget } from '../../src/types.js';
import { PACKAGE_ROOT, tempProject } from '../helpers.js';

/**
 * next/font/local carried by the output (src/fonts): the font file a Next.js page loads, its @font-face, Next's adjusted
 * fallback face and class, written once per call as a module every web target imports. The fixture font is Geist
 * Regular (SIL Open Font License 1.1, its licence in its own name table), copied from the `next` package.
 */

const DIR = join(PACKAGE_ROOT, 'tests', 'fixtures', 'fonts', 'local');
const FONT = readFileSync(join(DIR, 'Geist-Regular.ttf'));
const WEB: WebTarget[] = ['vue', 'svelte', 'angular'];

/** Next.js's own values for this file (next/font/local's getFallbackMetricsFromFontFile with fontkit, run once on it). */
const NEXT_FALLBACK = { fallbackFont: 'Arial', ascentOverride: '94.56%', descentOverride: '27.76%', lineGapOverride: '0.00%', sizeAdjust: '106.28%' };

/** The fixture's tables, by tag. */
function tables(b: Buffer): { tag: string; data: Buffer }[] {
  const out: { tag: string; data: Buffer }[] = [];
  for (let i = 0; i < b.readUInt16BE(4); i++) {
    const rec = 12 + i * 16;
    out.push({ tag: b.toString('latin1', rec, rec + 4), data: b.subarray(b.readUInt32BE(rec + 8), b.readUInt32BE(rec + 8) + b.readUInt32BE(rec + 12)) });
  }
  return out;
}

/** The fixture as WOFF 1.0 (each table deflated). */
function asWoff(b: Buffer): Buffer {
  // a table that does not shrink is stored as it is (the format's own rule)
  const list = tables(b).map((t) => {
    const deflated = deflateSync(t.data);
    return { ...t, packed: deflated.length < t.data.length ? deflated : t.data };
  });
  const head = Buffer.alloc(44 + list.length * 20);
  head.write('wOFF', 0, 'latin1');
  head.writeUInt32BE(0x00010000, 4);
  head.writeUInt16BE(list.length, 12);
  let at = head.length;
  const bodies: Buffer[] = [];
  list.forEach((t, i) => {
    const rec = 44 + i * 20;
    head.write(t.tag, rec, 'latin1');
    head.writeUInt32BE(at, rec + 4);
    head.writeUInt32BE(t.packed.length, rec + 8);
    head.writeUInt32BE(t.data.length, rec + 12);
    const padded = Buffer.concat([t.packed, Buffer.alloc((4 - (t.packed.length % 4)) % 4)]);
    bodies.push(padded);
    at += padded.length;
  });
  return Buffer.concat([head, ...bodies]);
}

/** The fixture as WOFF 2.0 with every table untransformed (glyf and loca with transform version 3), arbitrary tags. */
function asWoff2(b: Buffer): Buffer {
  const list = tables(b);
  const base128 = (n: number): number[] => {
    const bytes = [n & 0x7f];
    for (let v = Math.floor(n / 128); v > 0; v = Math.floor(v / 128)) bytes.unshift((v & 0x7f) | 0x80);
    return bytes;
  };
  const dir: number[] = [];
  for (const t of list) {
    dir.push(((t.tag === 'glyf' || t.tag === 'loca' ? 3 : 0) << 6) | 0x3f, ...Buffer.from(t.tag, 'latin1'), ...base128(t.data.length));
  }
  const packed = brotliCompressSync(Buffer.concat(list.map((t) => t.data)));
  const head = Buffer.alloc(48);
  head.write('wOF2', 0, 'latin1');
  head.writeUInt32BE(0x00010000, 4);
  head.writeUInt16BE(list.length, 12);
  head.writeUInt32BE(packed.length, 20);
  return Buffer.concat([head, Buffer.from(dir), packed]);
}

test('fonts: the adjusted fallback face is the one Next.js computes, from TTF, WOFF and WOFF2 alike', () => {
  for (const [name, bytes] of [['ttf', FONT], ['woff', asWoff(FONT)], ['woff2', asWoff2(FONT)]] as const) {
    const metrics = readFontMetrics(bytes);
    assert.ok(metrics, name);
    assert.deepEqual(fallbackMetrics(metrics, 'sans-serif'), NEXT_FALLBACK, name);
  }
  // not a font: no metrics, so a call that needs them is not carried
  assert.equal(readFontMetrics(Buffer.from('not a font file at all')), null);
});

function fontModule(files: EmittedFile[]): EmittedFile {
  const found = files.filter((f) => /\/next-font\/labelFont-[0-9a-f]{6}\.ts$/.test(f.path));
  assert.equal(found.length, 1, files.map((f) => f.path).join(', '));
  return found[0] as EmittedFile;
}

test('fonts: a next/font/local call in a shared module is carried on Vue, Svelte and Angular (clean, type-checked)', async () => {
  const r = await compile(join(DIR, 'FontLabel.tsx'), { targets: WEB });
  for (const tr of r.targets) {
    assert.equal(tr.status, 'clean', `${tr.target}: ${tr.diagnostics.map((d) => `${d.code} ${d.message}`).join('; ')}`);
    assert.ok(!tr.diagnostics.some((d) => d.code === 'next-font'), tr.target);
    const font = fontModule(tr.files);
    // the very bytes of the file the call names, with the faces and class Next.js writes
    assert.ok(font.contents.includes(`url(data:font/ttf;base64,${FONT.toString('base64')}) format('truetype')`), tr.target);
    assert.match(font.contents, /font-display: swap;/);
    assert.ok(font.contents.includes('src: local(\\"Arial\\");\\n  ascent-override: 94.56%;\\n  descent-override: 27.76%;\\n  line-gap-override: 0.00%;\\n  size-adjust: 106.28%;'), tr.target);
    assert.match(font.contents, /\.__className_([0-9a-f]{6}) \{\\n {2}font-family: '__labelFont_\1', '__labelFont_\1 Fallback';\\n\}/);
    assert.match(font.contents, /typeof document !== 'undefined'/);
    // the shared module imports it and keeps its export
    const shared = tr.files.find((f) => f.path.endsWith('fonts/local/fonts.ts'));
    assert.ok(shared, tr.target);
    assert.match(shared.contents, /import labelFontLoaded from '\.\/next-font\/labelFont-[0-9a-f]{6}';/);
    assert.match(shared.contents, /export const labelFont = labelFontLoaded;/);
    assert.ok(!shared.contents.includes('localFont'), tr.target);
  }
});

test('fonts: weight, style, variable and fallback reach the class, the variable class and the font object as in Next.js', async () => {
  const r = await compile(join(DIR, 'FontTitle.tsx'), { targets: ['vue'], typecheck: false });
  const tr = r.targets[0];
  assert.equal(tr?.status, 'clean');
  const font = tr?.files.find((f) => /next-font\/titleFont-[0-9a-f]{6}\.ts$/.test(f.path));
  assert.ok(font);
  const hash = /titleFont-([0-9a-f]{6})/.exec(font.path)?.[1] ?? '';
  const family = `'__titleFont_${hash}', '__titleFont_${hash} Fallback', system-ui`;
  assert.ok(font.contents.includes(`font-weight: 400;\\n  font-style: normal;\\n}`));
  assert.ok(font.contents.includes(`.__className_${hash} {\\n  font-family: ${family};\\n  font-weight: 400;\\n  font-style: normal;\\n}`));
  assert.ok(font.contents.includes(`.__variable_${hash} {\\n  --font-title: ${family};\\n}`));
  assert.ok(font.contents.includes(`fontFamily: "${family}",\n    fontWeight: 400,\n    fontStyle: 'normal',`));
  assert.ok(font.contents.includes(`variable: '__variable_${hash}'`));
});

test('fonts: several files, a folder beside the component\'s, declarations, display block and the serif fallback, as Next.js writes them', async () => {
  const r = await compile(join(PACKAGE_ROOT, 'tests', 'fixtures', 'fonts', 'outside', 'FontPair.tsx'), { targets: ['vue'], typecheck: false });
  const tr = r.targets[0];
  assert.equal(tr?.status, 'clean', tr?.diagnostics.map((d) => d.message).join('; '));
  const font = tr?.files.find((f) => /next-font\/pairFont-[0-9a-f]{6}\.ts$/.test(f.path));
  assert.ok(font);
  const hash = /pairFont-([0-9a-f]{6})/.exec(font.path)?.[1] ?? '';
  const data = `url(data:font/ttf;base64,${FONT.toString('base64')}) format('truetype')`;
  // one face per file, the call's declarations first (next/font/local's order)
  for (const weight of ['400', '700']) {
    assert.ok(font.contents.includes(`@font-face {\\n  font-feature-settings: \\"tnum\\";\\n  font-family: '__pairFont_${hash}';\\n  src: ${data};\\n  font-display: block;\\n  font-weight: ${weight};\\n  font-style: normal;\\n}`), weight);
  }
  // Next's fallback face against Times New Roman (values from next/font/local with fontkit on this file)
  assert.ok(font.contents.includes('src: local(\\"Times New Roman\\");\\n  ascent-override: 86.45%;\\n  descent-override: 25.38%;\\n  line-gap-override: 0.00%;\\n  size-adjust: 116.25%;'));
  // with two files neither the class nor the object names one weight or style
  assert.ok(font.contents.includes(`.__className_${hash} {\\n  font-family: '__pairFont_${hash}', '__pairFont_${hash} Fallback';\\n}`));
  assert.ok(font.contents.includes(`style: {\n    fontFamily: "'__pairFont_${hash}', '__pairFont_${hash} Fallback'",\n  },\n};`));
});

test('fonts: a weight range (a variable font) in an exported const keeps the range out of the class and the object', async () => {
  const p = tempProject({
    'type.ts': "import localFont from 'next/font/local';\nexport const display = localFont({ src: './Var.ttf', weight: '100 900', style: 'normal', adjustFontFallback: false });\n",
    'Title.tsx': "import { display } from './type';\nexport default function Title() { return <h1 className={display.className}>Title</h1>; }\n",
  });
  try {
    writeFileSync(p.file('Var.ttf'), FONT);
    const r = await compile(p.file('Title.tsx'), { targets: WEB, typecheck: false });
    for (const tr of r.targets) {
      assert.equal(tr.status, 'clean', `${tr.target}: ${tr.diagnostics.map((d) => d.message).join('; ')}`);
      const font = tr.files.find((f) => /next-font\/display-[0-9a-f]{6}\.ts$/.test(f.path));
      assert.ok(font, tr.target);
      const hash = /display-([0-9a-f]{6})/.exec(font.path)?.[1] ?? '';
      assert.ok(font.contents.includes('font-weight: 100 900;\\n  font-style: normal;\\n}'), tr.target);
      // the class sets the style (one value) but not the weight (a range); no fallback face when the call turns it off
      assert.ok(font.contents.includes(`.__className_${hash} {\\n  font-family: '__display_${hash}';\\n  font-style: normal;\\n}`), tr.target);
      assert.ok(font.contents.includes(`style: {\n    fontFamily: "'__display_${hash}'",\n    fontStyle: 'normal',\n  },\n};`), tr.target);
      assert.ok(!font.contents.includes('Fallback'), tr.target);
      const shared = tr.files.find((f) => f.path === 'type.ts');
      assert.match(shared?.contents ?? '', /export const display = displayLoaded;/);
    }
  } finally {
    p.remove();
  }
});

test('fonts: a call that cannot be carried keeps the warning and says why; a Google family keeps today\'s warning word for word', async () => {
  const p = tempProject({
    'Outside.tsx': "import localFont from 'next/font/local';\nconst a = localFont({ src: '../elsewhere/x.woff2' });\nexport default function Outside() { return <p className={a.className}>a</p>; }\n",
    'Missing.tsx': "import localFont from 'next/font/local';\nconst a = localFont({ src: './gone.woff2' });\nexport default function Missing() { return <p className={a.className}>a</p>; }\n",
    'Dynamic.tsx': "import localFont from 'next/font/local';\nconst file = './x.woff2';\nconst a = localFont({ src: file });\nexport default function Dynamic() { return <p className={a.className}>a</p>; }\n",
    'Optional.tsx': "import localFont from 'next/font/local';\nconst a = localFont({ src: './x.ttf', display: 'optional' });\nexport default function Optional() { return <p className={a.className}>a</p>; }\n",
    'Broken.tsx': "import localFont from 'next/font/local';\nconst a = localFont({ src: './x.ttf' });\nexport default function Broken() { return <p className={a.className}>a</p>; }\n",
    'Unmeasured.tsx': "import localFont from 'next/font/local';\nconst a = localFont({ src: './x.ttf', adjustFontFallback: false });\nexport default function Unmeasured() { return <p className={a.className}>a</p>; }\n",
    'Google.tsx': "import { Figtree } from 'next/font/google';\nconst a = Figtree({ subsets: ['latin'] });\nexport default function Google() { return <p className={a.className}>a</p>; }\n",
    'Eot.tsx': "import localFont from 'next/font/local';\nconst a = localFont({ src: './x.eot' });\nexport default function Eot() { return <p className={a.className}>a</p>; }\n",
    'Let.tsx': "import localFont from 'next/font/local';\nlet a = localFont({ src: './x.ttf', adjustFontFallback: false });\nexport default function Let() { return <p className={a.className}>a</p>; }\n",
    'x.ttf': 'not a font',
    'x.eot': 'not a font',
  });
  try {
    const cases: [string, string | null][] = [
      ['Eot.tsx', 'Not carried: ./x.eot is not a woff2, woff, ttf or otf file.'],
      ['Let.tsx', 'Not carried: Next.js takes a font loader call only as a module-level const.'],
      ['Outside.tsx', 'Not carried: ../elsewhere/x.woff2 is outside the project.'],
      ['Missing.tsx', 'Not carried: ./gone.woff2 is not in the project.'],
      ['Dynamic.tsx', 'Not carried: its options are not all literal values.'],
      ['Optional.tsx', 'Not carried: display "optional" depends on when the file arrives'],
      ['Broken.tsx', "Not carried: the metrics of ./x.ttf that Next.js's adjusted fallback face is built from could not be read."],
      ['Google.tsx', null],
    ];
    for (const [file, why] of cases) {
      const r = await compile(p.file(file), { targets: WEB, typecheck: false });
      for (const tr of r.targets) {
        const d = tr.diagnostics.filter((x) => x.code === 'next-font');
        assert.equal(d.length, 1, `${file} ${tr.target}`);
        assert.equal(d[0]?.severity, 'warning');
        const base = `next/font ${file === 'Google.tsx' ? 'Figtree' : 'localFont'} becomes a CSS font-family with a generic fallback; the font file is not loaded.`;
        if (why) assert.ok(d[0]?.message.startsWith(`${base} ${why}`), `${file} ${tr.target}: ${d[0]?.message}`);
        else assert.equal(d[0]?.message, base);
        assert.ok(!tr.files.some((f) => f.path.includes('next-font/')), `${file} ${tr.target}`);
      }
    }
    // with Next's fallback face turned off, the file is carried as it is (no metrics needed)
    const off = await compile(p.file('Unmeasured.tsx'), { targets: ['svelte'], typecheck: false });
    assert.ok(!off.targets[0]?.diagnostics.some((d) => d.code === 'next-font'));
    const carried = off.targets[0]?.files.find((f) => f.path.includes('next-font/'));
    assert.ok(carried && !carried.contents.includes('Fallback') && carried.contents.includes(`base64,${Buffer.from('not a font').toString('base64')}`));
  } finally {
    p.remove();
  }
});

test('fonts (verify harness): React\'s next/font/local loads the same CSS and gets the same object the converted output carries', async () => {
  const shim = localFontShim(join(DIR, 'fonts.ts'), join(PACKAGE_ROOT, 'tests', 'fixtures'), { className: '', style: { fontFamily: 'sans-serif' }, variable: '' });
  const r = await compile(join(DIR, 'FontLabel.tsx'), { targets: ['svelte'], typecheck: false });
  const font = fontModule(r.targets[0]?.files ?? []);
  const css = /const css =\s*("(?:[^"\\]|\\.)*");/.exec(font.contents)?.[1];
  assert.ok(css);
  const fonts = /^const fonts = (.*);$/m.exec(shim)?.[1];
  assert.ok(fonts);
  const table = JSON.parse(fonts) as Record<string, { hash: string; css: string; object: { className: string } }>;
  // keyed by the call's options as they are at run time
  const entry = table[JSON.stringify({ src: './Geist-Regular.ttf', display: 'swap' })];
  assert.ok(entry);
  assert.equal(entry.css, JSON.parse(css));
  assert.match(font.contents, new RegExp(`className: '${entry.object.className}'`));
  // a call the converter does not carry gets the fallback object the converted output has
  assert.match(shim, /if \(!font\) return fallback;/);
});
