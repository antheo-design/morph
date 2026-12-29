import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { sizeOf } from '../../src/analyzer/pictures.js';
import { svgAsMarkup } from '../../src/analyzer/svg-markup.js';
import { convertMorph, openMorph, saveMorph } from '../../src/morph-file/index.js';
import { compileFile } from '../../src/pipeline.js';
import { proveFile } from '../../src/proof/index.js';
import { publishFolder } from '../../src/registry/publish.js';
import type { Target, TargetResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';

// `import photo from './photo.png'`: a bundler gives code the address of a file, or the drawing in it as a component.

const png = (width: number, height: number): Buffer => {
  const bytes = Buffer.alloc(33);
  bytes.writeUInt32BE(0x89504e47, 0);
  bytes.writeUInt32BE(0x0d0a1a0a, 4);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
};
const LOGO = `<?xml version="1.0" encoding="UTF-8"?>
<!-- made by an editor -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:ed="http://example.com/ed" width="24" height="24" viewBox="0 0 24 24" ed:version="1">
  <metadata><ed:thing>x</ed:thing></metadata>
  <path class="mark" stroke-width="2" style="fill: #f00; stroke-linecap: round" d="M0 0h24v24H0z" onclick="steal()"/>
  <script>steal()</script>
</svg>
`;

const made: { remove: () => void }[] = [];
after(() => made.forEach((project) => project.remove()));

/** A project with these files; bytes are written as they are. */
function project(files: Record<string, string | Buffer>) {
  const at = tempProject(Object.fromEntries(Object.entries(files).filter((entry): entry is [string, string] => typeof entry[1] === 'string')));
  made.push(at);
  for (const [name, bytes] of Object.entries(files)) {
    if (typeof bytes === 'string') continue;
    mkdirSync(dirname(at.file(name)), { recursive: true });
    writeFileSync(at.file(name), bytes);
  }
  return at;
}

async function on(target: Target, files: Record<string, string | Buffer>, entry = 'app.tsx'): Promise<TargetResult & { text: (path: RegExp) => string }> {
  const [result] = (await compileFile(project(files).file(entry), { targets: [target] })).targets;
  assert.ok(result);
  return {
    ...result,
    text: (path) => {
      const file = result.files.find((f) => path.test(f.path));
      assert.ok(file, `${path} is not in ${result.files.map((f) => f.path).join(', ')}`);
      return file.contents;
    },
  };
}
const told = (result: TargetResult): string[] => result.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.severity} ${d.code}`);

const SHOWN = `import photo from './photo.png';
import logo from './logo.svg';

export function App() {
  return (
    <p>
      <img src={photo} alt="A field" />
      <img src={logo} alt="Acme" />
    </p>
  );
}
`;

for (const target of ['vue', 'svelte', 'angular'] as const) {
  test(`${target}: a picture stays the import it is, and its file goes along byte for byte`, async () => {
    const photo = png(40, 30);
    const out = await on(target, { 'app.tsx': SHOWN, 'photo.png': photo, 'logo.svg': LOGO });
    assert.deepEqual(told(out), []);
    assert.equal(out.status, 'clean');
    assert.equal(out.validated, true);
    const code = out.text(/^app\.ts$|^App\.\w+$/i);
    assert.match(code, /import photo from '\.\/photo\.png';/);
    assert.match(code, /import logo from '\.\/logo\.svg';/);
    const carried = out.files.find((f) => f.path === 'photo.png');
    assert.equal(carried?.encoding, 'base64');
    assert.deepEqual(Buffer.from(carried!.contents, 'base64'), photo);
    assert.equal(String(Buffer.from(out.text(/^logo\.svg$/), 'base64')), LOGO);
  });

  test(`${target}: a drawing used as a component is written out as one, however it is asked for`, async () => {
    const out = await on(target, {
      'app.tsx': "import Logo, { ReactComponent as Mark } from './logo.svg';\nimport Again from './logo.svg?react';\nexport const App = () => <p><Logo className=\"big\" /><Mark width={12} /><Again /></p>;\n",
      'logo.svg': LOGO,
    });
    assert.deepEqual(told(out), []);
    assert.ok(!out.files.some((f) => f.path.endsWith('.svg')), 'nobody asks for the address');
    const drawing = out.text(/logo-?svg\.\w+$/i);
    assert.match(drawing, /M0 0h24v24H0z/);
    assert.match(drawing, /stroke-width/);
    assert.doesNotMatch(drawing, /steal|metadata|ed:/);
    const code = out.text(/^app\.ts$|^App\.\w+$/i);
    for (const name of ['Logo', 'Mark', 'Again']) assert.match(code, new RegExp(`\\b${name}\\b`), `${name} is imported: ${code}`);
  });
}

test("Next's object for a picture is its address, and its size is what the file says", async () => {
  const files = { 'app.tsx': "import photo from '@/art/photo.png';\nexport const App = () => <img src={photo.src} width={photo.width} height={photo.height} alt=\"\" />;\n", 'tsconfig.json': '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "paths": { "@/*": ["./src/*"] } } }', 'src/art/photo.png': png(640, 480) };
  for (const target of ['vue', 'svelte', 'angular', 'react-native'] as const) {
    const out = await on(target, files);
    assert.deepEqual(told(out), [], target);
    const code = out.text(/^app\.tsx?$|^App\.\w+$/i);
    assert.match(code, /640/, target);
    assert.match(code, /480/, target);
    assert.doesNotMatch(code, /photo\.(?:src|width)/, target);
  }
});

test('next/image leaves none of its own props on the <img> of any target', async () => {
  for (const target of ['vue', 'svelte', 'angular'] as const) {
    const out = await on(target, { 'app.tsx': "import Image from 'next/image';\nimport photo from './photo.png';\nexport const App = () => <Image src={photo} alt=\"A field\" placeholder=\"blur\" priority quality={80} />;\n", 'photo.png': png(4, 3) });
    assert.doesNotMatch(out.text(/^app\.ts$|^App\.\w+$/i), /placeholder|priority|quality/, target);
  }
});

test("Angular is told the type of a picture, and only of the kinds its code asks for", async () => {
  const out = await on('angular', { 'app.tsx': SHOWN, 'photo.png': png(4, 3), 'logo.svg': LOGO });
  assert.match(out.text(/^pictures\.d\.ts$/), /declare module '\*\.png'[\s\S]*declare module '\*\.svg'/);
  assert.match(out.diagnostics.find((d) => d.code === 'angular-loader')?.message ?? '', /"\.png": "file", "\.svg": "file"/);
  const drawn = await on('angular', { 'app.tsx': "import Logo from './logo.svg';\nexport const App = () => <Logo />;\n", 'logo.svg': LOGO });
  assert.ok(!drawn.files.some((f) => f.path === 'pictures.d.ts'));
  assert.ok(!drawn.diagnostics.some((d) => d.code === 'angular-loader'));
});

test('React Native: a picture has the address its bundler knows, and an SVG file in an <img> is drawn', async () => {
  const out = await on('react-native', { 'app.tsx': SHOWN, 'photo.png': png(40, 30), 'logo.svg': LOGO });
  assert.deepEqual(told(out), []);
  assert.match(out.text(/^photo-png\.ts$/), /import file from '\.\/photo\.png';[\s\S]*resolveAssetSource\(file\)/);
  const code = out.text(/^app\.tsx$/);
  assert.match(code, /<LogoDrawing[^>]*Acme/);
  assert.match(out.text(/^logo-svg\.tsx$/), /<Path/);
  assert.ok(!out.files.some((f) => f.path === 'logo.svg'), 'nobody asks for its address');
});

test('React Native: an SVG file handed on as an address is told, because an <img> there draws none', async () => {
  const out = await on('react-native', { 'app.tsx': "import logo from './logo.svg';\nconst items = [{ id: 'a', icon: logo }];\nexport const App = () => <p>{items.map((item) => <img key={item.id} src={item.icon} alt=\"\" />)}</p>;\n", 'logo.svg': LOGO });
  assert.equal(out.status, 'partial');
  const [first] = out.diagnostics.filter((d) => d.code === 'native-image');
  assert.match(first?.message ?? '', /^logo\.svg is handed on as an address/);
  assert.equal(first?.line, 2);
});

test('React Native: a sound of the app is told, for it plays by its address only while the app is developed', async () => {
  const out = await on('react-native', { 'app.tsx': "import click from './click.mp3';\nexport const App = () => <button onClick={() => void new Audio(click).play()}>Play</button>;\n", 'click.mp3': Buffer.from('ID3') });
  assert.match(out.diagnostics.find((d) => d.code === 'native-media-file')?.message ?? '', /require\('\.\/click\.mp3'\)/);
});

test('a page in a web view has the picture itself, since it has no way to a file of the app', async () => {
  const photo = png(7, 5);
  const out = await on('react-native', { 'app.tsx': "import photo from './photo.png';\nimport { useEffect } from 'react';\nexport function App() {\n  useEffect(() => void document.body.appendChild(document.createElement('hr')), []);\n  return <img src={photo} alt=\"\" />;\n}\n", 'photo.png': photo });
  const inPage = out.files.filter((f) => f.kind === 'web' && f.contents.includes(photo.toString('base64')));
  assert.equal(inPage.length, 1, out.files.map((f) => `${f.kind} ${f.path}`).join('\n'));
});

test('a file that is missing, too large or no drawing is told by name', async () => {
  const missing = await on('vue', { 'app.tsx': "import photo from './gone.png';\nexport const App = () => <img src={photo} alt=\"\" />;\n" });
  assert.match(missing.diagnostics.find((d) => d.severity === 'error')?.message ?? '', /gone\.png/);
  const large = await on('vue', { 'app.tsx': "import photo from './large.png';\nexport const App = () => <img src={photo} alt=\"\" />;\n", 'large.png': Buffer.alloc(9 * 2 ** 20) });
  assert.deepEqual(told(large), ['warning file-not-carried']);
  const broken = await on('vue', { 'app.tsx': "import Logo from './logo.svg';\nexport const App = () => <p><Logo /></p>;\n", 'logo.svg': '<svg><path></svg>' });
  assert.ok(told(broken).includes('error svg-unread'), told(broken).join());
});

test('a .morph file carries the pictures its code imports, by an alias as well, and opens to the same output', async () => {
  const at = project({ 'app.tsx': "import photo from '@/art/photo.png';\nimport Logo from './logo.svg';\nexport function App() {\n  return (\n    <p>\n      <Logo />\n      <img src={photo} alt=\"\" />\n    </p>\n  );\n}\n", 'tsconfig.json': '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "paths": { "@/*": ["./src/*"] } } }', 'src/art/photo.png': png(9, 9), 'logo.svg': LOGO });
  const saved = await saveMorph(at.file('app.tsx'));
  assert.deepEqual(saved.refused, []);
  const opened = openMorph(saved.text!);
  assert.deepEqual(opened.assets.map((a) => a.path).sort(), ['logo.svg', 'src/art/photo.png']);
  for (const target of ['vue', 'react-native'] as const) {
    const [there] = (await compileFile(at.file('app.tsx'), { targets: [target], validate: false })).targets;
    assert.deepEqual((await convertMorph(opened, target, { validate: false })).files, there!.files, target);
  }
});

test('Proof reads an imported picture the way the conversion does', async () => {
  const at = project({ 'app.tsx': SHOWN, 'photo.png': png(40, 30), 'logo.svg': LOGO });
  for (const target of ['vue', 'svelte', 'angular'] as const) {
    const proof = await proveFile(at.file('app.tsx'), target);
    assert.deepEqual([proof.problem, proof.verdict], [null, 'proved'], `${target}: ${JSON.stringify(proof.reports).slice(0, 2000)}`);
  }
});

test('an item of a registry holds a drawing as text, and a component with a photo is not published', async () => {
  const at = project({ 'ui/mark.tsx': "import logo from './logo.svg';\nexport const Mark = () => <img src={logo} alt=\"Acme\" />;\n", 'ui/logo.svg': LOGO, 'ui/photo-card.tsx': "import photo from './photo.png';\nexport const PhotoCard = () => <img src={photo} alt=\"\" />;\n", 'ui/photo.png': png(4, 3) });
  const out = mkdtempSync(join(tmpdir(), 'morph-publish-'));
  made.push({ remove: () => rmSync(out, { recursive: true, force: true }) });
  const { scorecard } = await publishFolder(join(at.dir, 'ui'), { out, targets: ['vue'], baseUrl: 'https://registry.example.test/r' });
  const item = JSON.parse(readFileSync(join(out, 'vue', 'mark.json'), 'utf8')) as { files: { path: string; content: string }[] };
  assert.equal(item.files.find((f) => f.path.endsWith('logo.svg'))?.content, LOGO);
  assert.match(JSON.stringify(scorecard.components.find((c) => JSON.stringify(c).includes('photo-card'))), /holds text only/);
});

test('sizeOf reads what each kind of file says of itself', () => {
  const folder = mkdtempSync(join(tmpdir(), 'morph-sizes-'));
  made.push({ remove: () => rmSync(folder, { recursive: true, force: true }) });
  const size = (name: string, bytes: Buffer | string) => {
    writeFileSync(join(folder, name), bytes);
    return sizeOf(join(folder, name));
  };
  assert.deepEqual(size('a.png', png(3, 2)), { width: 3, height: 2 });
  assert.deepEqual(size('a.gif', Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x2c, 0x01, 0x05, 0x00, 0, 0])), { width: 300, height: 5 });
  // a marker with data before the frame
  assert.deepEqual(size('a.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc2, 0, 17, 8, 0, 20, 1, 0, 3, 0, 0, 0, 0])), { width: 256, height: 20 });
  assert.deepEqual(size('a.svg', '<svg viewBox="0 0 48 12"/>'), { width: 48, height: 12 });
  assert.deepEqual(size('b.svg', '<svg width="10px" height="8" viewBox="0 0 48 12"/>'), { width: 10, height: 8 });
  assert.equal(size('b.png', 'no picture'), null);
});

test('svgAsMarkup: styles, words and names that need quotes, and nothing for what is no whole drawing', () => {
  const code = svgAsMarkup('<svg><style><![CDATA[.a > .b { fill: red }]]></style><text x="1">Fish &amp; {chips}</text><use xlink:href="#a"/><g data-id="3" style="--ink: red; mask-type: alpha"/></svg>', 'art/2-fish.svg') ?? '';
  assert.match(code, /function Svg2FishSvg|function \w*2FishSvg/);
  assert.match(code, /\{"\.a > \.b \{ fill: red \}"\}/);
  assert.match(code, /\{"Fish & \{chips\}"\}/);
  assert.match(code, /xlinkHref="#a"/);
  assert.match(code, /data-id="3" style=\{\{ "--ink": "red", maskType: "alpha" \}\}/);
  for (const bad of ['', 'text', '<g/>', '<svg>', '<svg/><svg/>', '<svg><path></svg>', '<svg>loose words</svg>']) assert.equal(svgAsMarkup(bad, 'a.svg'), null, bad);
});
