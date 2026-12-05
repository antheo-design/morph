import localFont from 'next/font/local';

/** A title set in a local font called in its own file, with a weight, a CSS variable and a fallback list. */
const titleFont = localFont({ src: [{ path: './Geist-Regular.ttf', weight: '400', style: 'normal' }], variable: '--font-title', fallback: ['system-ui'] });

export default function FontTitle({ title = 'Every glyph from the same file' }: { title?: string }) {
  return (
    <div className={titleFont.variable}>
      <h1 className={titleFont.className} style={{ fontSize: 28, margin: 0 }}>{title}</h1>
      <p style={{ fontFamily: 'var(--font-title)', fontSize: 18, fontWeight: titleFont.style.fontWeight }}>Read through the variable</p>
    </div>
  );
}
