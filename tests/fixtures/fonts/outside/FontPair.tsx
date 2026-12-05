import { useState } from 'react';
import localFont from 'next/font/local';

/**
 * Two weights from a folder beside this one, a declaration of their own, the serif fallback face and display block.
 * A press switches the label to the bold face.
 */
const pairFont = localFont({
  src: [
    { path: '../local/Geist-Regular.ttf', weight: '400', style: 'normal' },
    { path: '../local/Geist-Regular.ttf', weight: '700', style: 'normal' },
  ],
  adjustFontFallback: 'Times New Roman',
  declarations: [{ prop: 'font-feature-settings', value: '"tnum"' }],
  display: 'block',
});

export default function FontPair({ label = 'Ledger 1,234.50 settled' }: { label?: string }) {
  const [bold, setBold] = useState(false);
  return (
    <button type="button" className={pairFont.className} onClick={() => setBold((b) => !b)} style={{ fontSize: 30, fontWeight: bold ? 700 : 400, padding: 16, border: 'none', background: '#fff', color: '#111' }}>
      {bold ? 'Bold ledger 9,876.10 due' : label}
    </button>
  );
}
