import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { batch, compile } from '../../src/index.js';
import { fontFaces, googleCarriedBy, googleFallback, googleUrl, type NextFontData } from '../../src/fonts/google.js';
import { googleFontShim } from '../../src/fonts/shim.js';
import type { WebTarget } from '../../src/types.js';
import { endlessRedirect, startRegistry } from '../registry-server.js';
import { PACKAGE_ROOT, tempProject } from '../helpers.js';

/**
 * next/font/google behind the fonts option (src/fonts/google.ts). No test here touches the network: every run is
 * `offline` over a cache filled with a recorded CSS text and the local fixture font, so a request the code would make
 * is a cache miss, which these tests see as a refusal.
 */

const WEB: WebTarget[] = ['vue', 'svelte', 'angular'];
const FONT = readFileSync(join(PACKAGE_ROOT, 'tests', 'fixtures', 'fonts', 'local', 'Geist-Regular.ttf'));

/** The entries of the project's `next` package data these tests read (values copied from next 16's own files). */
const FAMILIES: NextFontData['families'] = {
  'Source Serif 4': { weights: ['200', '300', '400', '500', '600', '700', '800', '900', 'variable'], styles: ['normal', 'italic'], axes: [{ tag: 'opsz', min: 8, max: 60 }, { tag: 'wght', min: 200, max: 900 }], subsets: ['latin', 'latin-ext'] },
  Figtree: { weights: ['300', '400', '500', '600', '700', '800', '900', 'variable'], styles: ['normal', 'italic'], axes: [{ tag: 'wght', min: 300, max: 900 }], subsets: ['latin', 'latin-ext'] },
  Inter: { weights: ['100', '200', '300', '400', '500', '600', '700', '800', '900', 'variable'], styles: ['normal', 'italic'], axes: [{ tag: 'opsz', min: 14, max: 32 }, { tag: 'wght', min: 100, max: 900 }], subsets: ['latin'] },
};
const CAPSIZE: NextFontData['capsize'] = {
  sourceSerif4: { category: 'serif', ascent: 1036, descent: -335, lineGap: 0, unitsPerEm: 1000, xWidthAvg: 479 },
  figtree: { category: 'sans-serif', ascent: 950, descent: -250, lineGap: 0, unitsPerEm: 1000, xWidthAvg: 449 },
  inter: { category: 'sans-serif', ascent: 1984, descent: -494, lineGap: 0, unitsPerEm: 2048, xWidthAvg: 978 },
  arial: { category: 'sans-serif', ascent: 1854, descent: -434, lineGap: 67, unitsPerEm: 2048, xWidthAvg: 913 },
  timesNewRoman: { category: 'serif', ascent: 1825, descent: -443, lineGap: 87, unitsPerEm: 2048, xWidthAvg: 832 },
};

test('fonts (google): the URL and the fallback face are the ones Next.js builds (values from next 16 run on the same calls)', () => {
  assert.equal(googleUrl('Source Serif 4', ['variable'], ['normal'], FAMILIES['Source Serif 4']?.axes, undefined, 'swap'), 'https://fonts.googleapis.com/css2?family=Source+Serif+4:wght@200..900&display=swap');
  assert.equal(googleUrl('Figtree', ['variable'], ['normal'], FAMILIES.Figtree?.axes, undefined, 'swap'), 'https://fonts.googleapis.com/css2?family=Figtree:wght@300..900&display=swap');
  assert.equal(googleUrl('Figtree', ['400', '700'], ['normal', 'italic'], FAMILIES.Figtree?.axes, undefined, 'swap'), 'https://fonts.googleapis.com/css2?family=Figtree:ital,wght@0,400;0,700;1,400;1,700&display=swap');
  assert.equal(googleUrl('Source Serif 4', ['variable'], ['normal'], FAMILIES['Source Serif 4']?.axes, ['opsz'], 'swap'), 'https://fonts.googleapis.com/css2?family=Source+Serif+4:opsz,wght@8..60,200..900&display=swap');
  assert.equal(googleUrl('Inter', ['500'], ['normal'], FAMILIES.Inter?.axes, undefined, 'swap'), 'https://fonts.googleapis.com/css2?family=Inter:wght@500&display=swap');
  assert.deepEqual(googleFallback('Source Serif 4', CAPSIZE), { fallbackFont: 'Times New Roman', ascentOverride: '87.87%', descentOverride: '28.41%', lineGapOverride: '0.00%', sizeAdjust: '117.91%' });
  assert.deepEqual(googleFallback('Figtree', CAPSIZE), { fallbackFont: 'Arial', ascentOverride: '94.32%', descentOverride: '24.82%', lineGapOverride: '0.00%', sizeAdjust: '100.72%' });
  assert.deepEqual(googleFallback('Inter', CAPSIZE), { fallbackFont: 'Arial', ascentOverride: '90.44%', descentOverride: '22.52%', lineGapOverride: '0.00%', sizeAdjust: '107.12%' });
});

const CSS_URL = 'https://fonts.googleapis.com/css2?family=Figtree:wght@300..900&display=swap';
const FILE_URL = 'https://fonts.gstatic.com/s/figtree/v9/latin.ttf';
/** The shape of Google's answer: a comment per subset, a face per subset with its range. */
const recorded = (fileUrl: string): string =>
  `/* latin */\n@font-face {\n  font-family: 'Figtree';\n  font-style: normal;\n  font-weight: 300 900;\n  font-display: swap;\n  src: url(${fileUrl}) format('truetype');\n  unicode-range: U+0000-00FF;\n}\n`;

function project(css: string | null, file: Buffer = FONT): ReturnType<typeof tempProject> & { cache: string } {
  const p = tempProject({
    'Label.tsx': "import { Figtree } from 'next/font/google';\nconst sans = Figtree({ subsets: ['latin'], display: 'swap' });\nexport default function Label() { return <p className={sans.className}>Label</p>; }\n",
    'node_modules/next/dist/compiled/@next/font/dist/google/font-data.json': JSON.stringify(FAMILIES),
    'node_modules/next/dist/server/capsize-font-metrics.json': JSON.stringify(CAPSIZE),
  });
  const cache = join(p.dir, 'font-cache');
  mkdirSync(cache, { recursive: true });
  const key = (url: string): string => join(cache, createHash('sha256').update(url).digest('hex'));
  if (css !== null) writeFileSync(key(CSS_URL), css);
  writeFileSync(key(FILE_URL), file);
  return { ...p, cache };
}

test('fonts (google): with the option, the downloaded files are carried on every target; without it, nothing changes', async () => {
  const p = project(recorded(FILE_URL));
  try {
    const off = await compile(p.file('Label.tsx'), { targets: WEB, typecheck: false });
    const on = await compile(p.file('Label.tsx'), { targets: WEB, typecheck: false, fonts: { cache: p.cache, offline: true } });
    for (const target of WEB) {
      const before = off.targets.find((r) => r.target === target);
      const after = on.targets.find((r) => r.target === target);
      assert.ok(before && after);
      assert.deepEqual(before.diagnostics.filter((d) => d.code === 'next-font').map((d) => d.message), ['next/font Figtree becomes a CSS font-family with a generic fallback; the font file is not loaded.']);
      assert.ok(!before.files.some((f) => f.path.includes('next-font/')));
      assert.equal(after.status, 'clean', `${target}: ${after.diagnostics.map((d) => d.message).join('; ')}`);
      const font = after.files.find((f) => /next-font\/sans-[0-9a-f]{6}\.ts$/.test(f.path));
      assert.ok(font, target);
      const hash = /sans-([0-9a-f]{6})/.exec(font.path)?.[1] ?? '';
      // where it came from, Google's face with its range and our family name, the file as data, Next's fallback face
      assert.ok(font.contents.includes(`Google Fonts, ${CSS_URL}, downloaded at conversion time`), target);
      assert.ok(font.contents.includes(`font-family: '__sans_${hash}';\\n  font-style: normal;\\n  font-weight: 300 900;`), target);
      assert.ok(font.contents.includes(`src: url(data:font/ttf;base64,${FONT.toString('base64')}) format('truetype');\\n  unicode-range: U+0000-00FF;`), target);
      assert.ok(font.contents.includes('src: local(\\"Arial\\");\\n  ascent-override: 94.32%;\\n  descent-override: 24.82%;\\n  line-gap-override: 0.00%;\\n  size-adjust: 100.72%;'), target);
      assert.ok(font.contents.includes(`.__className_${hash} {\\n  font-family: '__sans_${hash}', '__sans_${hash} Fallback';\\n  font-style: normal;\\n}`), target);
      assert.ok(!font.contents.includes('fonts.gstatic.com/s/'), target);
    }
  } finally {
    p.remove();
  }
});

test('fonts (google): batch carries the option into its worker thread, and without it nothing changes', async () => {
  const p = project(recorded(FILE_URL));
  const outOn = join(p.dir, 'out-on');
  const outOff = join(p.dir, 'out-off');
  try {
    const off = await batch(p.dir, { targets: WEB, typecheck: false, outDir: outOff });
    const on = await batch(p.dir, { targets: WEB, typecheck: false, outDir: outOn, fonts: { cache: p.cache, offline: true } });
    for (const target of WEB) {
      assert.deepEqual(off.totals.byTarget[target], { clean: 0, partial: 1, unsupported: 0 }, target);
      assert.deepEqual(on.totals.byTarget[target], { clean: 1, partial: 0, unsupported: 0 }, target);
      const written = readdirSync(join(outOn, target, 'next-font'));
      assert.equal(written.length, 1, target);
      assert.match(written[0] ?? '', /^sans-[0-9a-f]{6}\.ts$/);
      assert.ok(readFileSync(join(outOn, target, 'next-font', written[0] ?? ''), 'utf8').includes(`data:font/ttf;base64,${FONT.toString('base64')}`), target);
      assert.equal(existsSync(join(outOff, target, 'next-font')), false, target);
    }
    assert.ok(off.topCauses.some((c) => c.code === 'next-font'));
    assert.ok(!on.topCauses.some((c) => c.code === 'next-font'));
  } finally {
    p.remove();
  }
});

test('fonts (google): verify gives the React page the very files and class the output carries, and the fallback object for any other call', async () => {
  const p = project(recorded(FILE_URL));
  try {
    const on = await compile(p.file('Label.tsx'), { targets: ['vue'], typecheck: false, fonts: { cache: p.cache, offline: true } });
    const font = on.targets[0]?.files.find((f) => /next-font\/sans-[0-9a-f]{6}\.ts$/.test(f.path));
    const hash = /sans-([0-9a-f]{6})/.exec(font?.path ?? '')?.[1] ?? '';
    assert.ok(hash);
    const carried = googleCarriedBy(on.analysis);
    assert.ok(carried, 'the fonts option recorded what the conversion carried');
    const shim = googleFontShim(p.file('Label.tsx'), carried, () => ({ className: 'generic', style: { fontFamily: 'serif' }, variable: '' }));
    // the React page's Figtree(...) looks its call up by the same key the conversion used
    assert.ok(shim.includes(`"Figtree\\u0000{\\"subsets\\":[\\"latin\\"],\\"display\\":\\"swap\\"}"`), shim.slice(0, 300));
    assert.ok(shim.includes(`"className":"__className_${hash}"`));
    assert.ok(shim.includes(`font-family: '__sans_${hash}'`));
    assert.ok(shim.includes(`export const Figtree = (options) => load("Figtree" + '\\0' + JSON.stringify(options), {"className":"generic"`));
  } finally {
    p.remove();
  }
});

test('fonts (google): each conversion of a project has the fonts of its own files, whatever is converted after it', async () => {
  const p = project(recorded(FILE_URL));
  const italic = "Figtree({ subsets: ['latin'], display: 'swap', style: 'italic' })";
  writeFileSync(p.file('Other.tsx'), `import { Figtree } from 'next/font/google';\nconst other = ${italic};\nexport default function Other() { return <p className={other.className}>Other</p>; }\n`);
  try {
    const options = { targets: ['vue' as const], typecheck: false, fonts: { cache: p.cache, offline: true } };
    const label = await compile(p.file('Label.tsx'), options);
    const other = await compile(p.file('Other.tsx'), options);
    const keys = (r: typeof label): string[] => [...(googleCarriedBy(r.analysis)?.keys() ?? [])];
    assert.deepEqual(keys(label), ['Figtree\0{"subsets":["latin"],"display":"swap"}']);
    assert.deepEqual(keys(other), ['Figtree\0{"subsets":["latin"],"display":"swap","style":"italic"}']);
    const without = await compile(p.file('Label.tsx'), { targets: ['vue'], typecheck: false });
    assert.equal(googleCarriedBy(without.analysis), undefined);
  } finally {
    p.remove();
  }
});

test('fonts (google): a download that fails, a file outside fonts.gstatic.com, CSS that is not only font faces, a file that is not a font or too large: the warning stays and says why', async () => {
  const notOnlyFaces = "* { content: 'x' }";
  const missing = project(null);
  const elsewhere = project(recorded('https://example.com/figtree.woff2'));
  const extraRule = project(`${recorded(FILE_URL)}@import url(https://example.com/x.css);\n`);
  const extraDecl = project(recorded(FILE_URL).replace('font-display: swap;', 'font-display: swap;\n  background: url(https://example.com/x.png);'));
  const ruleBefore = project(`${notOnlyFaces}\n${recorded(FILE_URL)}`);
  const notFont = project(recorded(FILE_URL), Buffer.from('<html>not a font</html>'));
  const fakeHeader = project(recorded(FILE_URL), Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.alloc(60)]));
  const huge = project(recorded(FILE_URL), Buffer.concat([FONT, Buffer.alloc(2 * 1024 * 1024)]));
  const all = [missing, elsewhere, extraRule, extraDecl, ruleBefore, notFont, fakeHeader, huge];
  try {
    const declaration = 'Not carried: Google Fonts\' CSS for Figtree holds a declaration a font face does not take from Google Fonts.';
    const cases: [typeof missing, string][] = [
      [missing, `Not carried: the download failed: ${CSS_URL} is not in the font cache and the run is offline.`],
      // refused as it is read, before any file is asked for
      [elsewhere, declaration],
      [extraRule, "Not carried: Google Fonts' CSS for Figtree holds something other than @font-face rules."],
      [extraDecl, declaration],
      [ruleBefore, "Not carried: Google Fonts' CSS for Figtree holds something other than @font-face rules."],
      [notFont, `Not carried: ${FILE_URL} is not a readable ttf font file.`],
      [fakeHeader, `Not carried: ${FILE_URL} is not a readable ttf font file.`],
      [huge, `Not carried: the download failed: ${FILE_URL} is larger than 2097152 bytes.`],
    ];
    for (const [p, why] of cases) {
      const r = await compile(p.file('Label.tsx'), { targets: WEB, typecheck: false, fonts: { cache: p.cache, offline: true } });
      for (const tr of r.targets) {
        const d = tr.diagnostics.filter((x) => x.code === 'next-font');
        assert.equal(d.length, 1);
        assert.equal(d[0]?.message, `next/font Figtree becomes a CSS font-family with a generic fallback; the font file is not loaded. ${why}`);
        assert.equal(tr.status, 'partial');
      }
    }
  } finally {
    for (const p of all) p.remove();
  }
});

test('fonts (google): the faces are rebuilt from checked declarations; the downloaded text is never written as it is', () => {
  const faces = fontFaces(`/* latin-ext */\n@font-face {\n  font-family: 'Figtree';\n  font-style: italic;\n  font-weight: 300 900;\n  font-display: swap;\n  src: url(https://fonts.gstatic.com/s/figtree/v9/a-b_C.woff2) format('woff2');\n  unicode-range: U+0100-02BA, U+02BD-02C5, U+1E00-1E9F;\n}\n`);
  assert.deepEqual(faces, [[['font-family', "'Figtree'"], ['font-style', 'italic'], ['font-weight', '300 900'], ['font-display', 'swap'], ['src', "url(https://fonts.gstatic.com/s/figtree/v9/a-b_C.woff2) format('woff2')"], ['unicode-range', 'U+0100-02BA, U+02BD-02C5, U+1E00-1E9F']]]);
  assert.equal(fontFaces(''), 'holds no @font-face rule');
  assert.equal(fontFaces("@font-face { font-family: 'A'; src: url(https://fonts.gstatic.com/x.woff2) format('woff2') } } body { color: red }"), 'holds something other than @font-face rules');
  assert.equal(fontFaces("@font-face { font-family: 'A}'; }"), 'holds a declaration a font face does not take from Google Fonts');
  assert.equal(fontFaces("@font-face { src: url(https://fonts.gstatic.com.evil.example/x.woff2) format('woff2'); }"), 'holds a declaration a font face does not take from Google Fonts');
});

test('fonts (google): an answer that is not the file is not read to its end: the connection is closed, and the warning says why', { timeout: 60_000 }, async () => {
  const p = project(null);
  const endless = endlessRedirect('/elsewhere');
  const server = await startRegistry({ '/': endless.route });
  // the one request of this run goes to the server above in place of fonts.googleapis.com
  const real = https.request;
  let asked = 0;
  https.request = ((_url: string, options: http.RequestOptions, on: (res: http.IncomingMessage) => void) => {
    asked++;
    return http.request(`${server.base}/`, options, on);
  }) as typeof real;
  syncBuiltinESMExports();
  try {
    const r = await compile(p.file('Label.tsx'), { targets: ['vue'], typecheck: false, fonts: { cache: p.cache } });
    assert.equal(asked, 1);
    assert.ok(r.targets[0]?.diagnostics.some((d) => d.code === 'next-font' && /answered 302 \(a redirect, not followed\)/.test(d.message)), JSON.stringify(r.targets[0]?.diagnostics));
    const until = Date.now() + 3000;
    while (!endless.closed() && Date.now() < until) await new Promise((done) => setTimeout(done, 20));
    assert.equal(endless.closed(), true, `the server is still sending: ${Math.round(endless.sent() / 2 ** 20)} MB so far`);
  } finally {
    https.request = real;
    syncBuiltinESMExports();
    await server.close();
    p.remove();
  }
});
