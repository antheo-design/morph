import { useState } from 'react';
import { labelFont } from './fonts';

/** A label set in a local font read from a shared module; a press changes its text. */
export default function FontLabel({ text = 'Quiet hands make bright worlds' }: { text?: string }) {
  const [pressed, setPressed] = useState(false);
  return (
    <button type="button" className={labelFont.className} onClick={() => setPressed((p) => !p)} style={{ fontSize: 32, padding: 16, border: 'none', background: '#fff', color: '#111' }}>
      {pressed ? 'Wavy jugs fix quirky zebras' : text}
    </button>
  );
}
