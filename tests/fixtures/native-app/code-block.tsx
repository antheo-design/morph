import { useState } from 'react';

const SAMPLE = `export function add(a, b) {
  return a + b;
}`;

export function CodeBlock({ code = SAMPLE, file = 'add.js', numbers = true }: { code?: string; file?: string; numbers?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [wrap, setWrap] = useState(false);

  async function copy() {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <figure className="overflow-hidden rounded-lg bg-neutral-900 text-neutral-100">
      <figcaption className="flex items-center justify-between border-b border-white/10 px-4 py-2 text-xs text-neutral-400">
        <span className="font-mono">{file}</span>
        <span className="flex gap-3">
          <button type="button" onClick={() => setWrap(!wrap)} aria-pressed={wrap}>Wrap</button>
          <button type="button" onClick={copy} className="hover:text-white">{copied ? 'Copied' : 'Copy'}</button>
        </span>
      </figcaption>
      <pre className={`p-4 font-mono text-[13px] leading-6 ${wrap ? 'whitespace-pre-wrap' : 'overflow-x-auto'}`}>
        <code>
          {code.split('\n').map((line, i) => (
            <span key={i} className="block">
              {numbers && <span className="mr-4 inline-block w-6 select-none text-right text-neutral-600">{i + 1}</span>}
              {line}
            </span>
          ))}
        </code>
      </pre>
    </figure>
  );
}
