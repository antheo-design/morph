import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadNativeHelper, toNative } from '../native-helpers.js';
import { inWebView } from './web-view.js';

const TITLE = `import { Source_Serif_4, Inter as Sans } from 'next/font/google';
export const serif = Source_Serif_4({ subsets: ['latin'], weight: ['400', '600'], variable: '--font-serif' });
export const sans = Sans({ subsets: ['latin'], weight: '500', style: 'italic' });
export function Title({ text }: { text: string }) {
  return (
    <div>
      <h2 className={serif.className}>{text}</h2>
      <p style={sans.style}>small</p>
      <div className={serif.variable}><span style={{ fontFamily: 'var(--font-serif)' }}>variable</span></div>
    </div>
  );
}
`;
const PROJECT = { 'package.json': '{"dependencies":{"react":"19.3.0","next":"16.3.3"}}' };

describe('next/font on a phone', () => {
  it('gives the class, the style and the variable Next.js gives, with the family by its name', async () => {
    const { text, diagnostics } = await toNative({ 'title.tsx': TITLE, ...PROJECT }, 'title.tsx', { webViews: false });
    const code = text('title.tsx');
    assert.doesNotMatch(code, /next\/font|Source_Serif_4\(/);
    assert.match(code, /className: ["']font-source-serif-4["']/);
    assert.match(code, /style: \{\s*fontFamily: ["']Inter["'],\s*fontWeight: ["']500["'] as const,\s*fontStyle: ["']italic["'] as const/);
    assert.match(code, /variable: ["']variable-font-serif["']/);
    // the heading has it by class, the small print by style, the last words by a variable a box around them sets
    const looks = code.slice(code.indexOf('StyleSheet.create('));
    assert.deepEqual([...looks.matchAll(/fontFamily: '([^']+)'/g)].map((m) => m[1]).sort(), ['Inter', 'Source Serif 4', 'Source Serif 4']);
    assert.match(looks, /fontFamily: 'Inter',[^}]*fontWeight: '500',\s*fontStyle: 'italic'/);
    const said = diagnostics.filter((d) => d.code === 'native-font').map((d) => [d.severity, d.line, d.message]);
    assert.deepEqual(said.map(([severity, line]) => [severity, line]), [['info', 2], ['info', 3]]);
    assert.match(String(said[0]?.[2]), /@expo-google-fonts\/source-serif-4 and call useFonts\(\{ 'Source Serif 4': SourceSerif4_400Regular \}\)/);
    assert.match(String(said[1]?.[2]), /useFonts\(\{ 'Inter': Inter_500Medium_Italic \}\)/);
    assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
  });

  it('names a font file by the constant that holds it, and says which file to load', async () => {
    const source = `import localFont from 'next/font/local';
const brand = localFont({ src: [{ path: './Brand.woff2', weight: '400' }] });
export function Mark() { return <b className={brand.className}>x</b>; }
`;
    const { text, diagnostics } = await toNative({ 'mark.tsx': source, ...PROJECT }, 'mark.tsx', { webViews: false });
    assert.match(text('mark.tsx'), /fontFamily: ["']brand["']/);
    assert.match(diagnostics.find((d) => d.code === 'native-font')?.message ?? '', /its file \(\.\/Brand\.woff2\) with useFonts of expo-font under the name 'brand'/);
  });
});

describe('next/font on a page in a web view', () => {
  it('is asked of Google by the page', async () => {
    const { text, refused } = await inWebView({ 'title.tsx': TITLE, ...PROJECT });
    assert.equal(refused, null);
    const page = text('morph-web/title.tsx');
    assert.match(page, /import \{ googleFont \} from '\.\.\/morph-native\/web-font';\nconst Source_Serif_4 = googleFont\('Source Serif 4'\);\nconst Sans = googleFont\('Inter'\);/);
    // without the font list of Next.js there is no range to ask for, and a wrong one is refused by Google
    assert.match(page, /export const serif = Source_Serif_4\(\{ subsets/);
  });

  it('asks for the weights and slants of the call, in the order Google takes them', async () => {
    const { addressOf } = await loadNativeHelper<typeof import('../../native-runtime/web-font.js')>('web-font');
    const asked = (options: Parameters<typeof addressOf>[2], range?: string): string => addressOf('Source Serif 4', range, options).replace('https://fonts.googleapis.com/css2?family=Source+Serif+4', '');
    assert.equal(asked({}), '&display=swap');
    assert.equal(asked({}, '200..900'), ':wght@200..900&display=swap');
    assert.equal(asked({ weight: ['600', '400'], display: 'block' }, '200..900'), ':wght@400;600&display=block');
    assert.equal(asked({ weight: 'variable', style: ['normal', 'italic'] }, '200..900'), ':ital,wght@0,200..900;1,200..900&display=swap');
    assert.equal(asked({ style: 'italic', weight: ['400', '700'] }), ':ital,wght@1,400;1,700&display=swap');
  });

  it('still refuses font files, which only the build of Next.js serves', async () => {
    const { refused } = await inWebView({ 'mark.tsx': `import localFont from 'next/font/local';\nconst brand = localFont({ src: './Brand.woff2' });\nexport function Mark() { return <b className={brand.className}>x</b>; }\n`, ...PROJECT });
    assert.match(refused ?? '', /next\/font\/local/);
  });
});

it('takes the first of a list of fonts that comes when the app runs, and the phone\'s own for the names every browser knows', async () => {
  for (const [OS, mono] of [['ios', 'Menlo'], ['android', 'monospace']] as const) {
    const { cssFont } = await loadNativeHelper<{ cssFont(value: string | null | undefined): string | undefined }>('look-css.ts', { 'react-native': { Platform: { OS } } });
    assert.deepEqual([`'Permanent Marker', cursive`, '"Inter", sans-serif', 'Inter', 'monospace', 'system-ui, sans-serif', '', null].map(cssFont), ['Permanent Marker', 'Inter', 'Inter', mono, undefined, undefined, undefined]);
  }
  const { text, diagnostics } = await toNative({ 'src.tsx': `export function A({ font = "'Marker Felt', cursive" }: { font?: string }) { return <p style={{ fontFamily: font }}>x</p>; }` }, 'src.tsx', { webViews: false });
  assert.match(text('src.tsx'), /fontFamily: cssFont\(font\)/);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
});
