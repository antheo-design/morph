import { useMemo, useState, type ReactNode } from 'react';

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|`(.+?)`|\[(.+?)\]\((.+?)\)/g;
  let last = 0, m: RegExpExecArray | null, k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(<strong key={k++}>{m[1]}</strong>);
    else if (m[2]) out.push(<code key={k++} className="rounded bg-gray-100 px-1">{m[2]}</code>);
    else out.push(<a key={k++} href={m[4]} className="text-blue-600 underline">{m[3]}</a>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function render(md: string) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={blocks.length} className="list-disc pl-5">{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>);
    list = [];
  };
  for (const line of md.split('\n')) {
    if (line.startsWith('- ')) { list.push(line.slice(2)); continue; }
    flush();
    const h = /^(#{1,3}) (.+)$/.exec(line);
    if (h) {
      const Tag = `h${h[1].length}` as 'h1' | 'h2' | 'h3';
      blocks.push(<Tag key={blocks.length}>{inline(h[2])}</Tag>);
    } else if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line)}</p>);
  }
  flush();
  return blocks;
}

export function MarkdownPreview() {
  const [text, setText] = useState('# Title\nSome **bold** and `code`, see [https://example.com](https://example.com)');
  const html = useMemo(() => render(text), [text]);
  return (
    <div className="grid gap-4">
      <textarea aria-label="Markdown" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="prose">{html}</div>
    </div>
  );
}
