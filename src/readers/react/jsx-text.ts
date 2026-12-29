/**
 * JSX's own whitespace rule. Text on one line stays as it is. In text that spans lines, each line loses the space at its
 * broken ends, empty lines go, and what is left is joined by one space. Entities are already characters here.
 */
export function jsxText(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/);
  if (lines.length === 1) return raw.replace(/\t/g, ' ');
  return lines
    .map((line, i) => {
      let text = line.replace(/\t/g, ' ');
      if (i > 0) text = text.replace(/^ +/, '');
      if (i < lines.length - 1) text = text.replace(/ +$/, '');
      return text;
    })
    .filter((line) => line !== '')
    .join(' ');
}

/** In a quoted attribute a line break and the indent after it are one space. */
export function jsxAttributeText(raw: string): string {
  return raw.replace(/\r?\n\s*/g, ' ');
}
