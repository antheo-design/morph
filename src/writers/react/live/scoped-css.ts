import { parseCss, type AST } from 'svelte/compiler';

type Relative = AST.CSS.RelativeSelector;
interface Edit {
  start: number;
  end: number;
  text: string;
}

export interface Scoped {
  css: string;
  /** what the sheet asks for that cannot be kept to one component this way, in a few words */
  problems: string[];
}

/**
 * A style sheet of Svelte or Angular that reaches only the elements of its component, as one for a page that has many: each part
 * of a selector asks for the attribute those elements are written with, and animations get a name of their own. Both frameworks
 * do the same with names they make up. Svelte counts the first such part of a selector towards how specific it is and no
 * other, Angular counts every one.
 */
export function scopedCss(css: string, attribute: string, source: 'svelte' | 'angular'): Scoped {
  const problems: string[] = [];
  const edits: Edit[] = [];
  const own = `[${attribute}]`;
  const name = (n: string): string => `${attribute}-${n}`;
  const sheet = parseCss(css);
  const animations = new Set<string>();
  const nodes = (list: readonly AST.CSS.Node[], visit: (n: AST.CSS.Node) => void): void => {
    for (const n of list) {
      visit(n);
      if (n.type === 'Rule' || (n.type === 'Atrule' && n.block && !isKeyframes(n))) nodes(n.block!.children, visit);
    }
  };

  const rule = (list: readonly AST.CSS.Node[], inside: boolean): void => {
    for (const n of list) {
      if (n.type === 'Atrule' && n.block && !isKeyframes(n)) rule(n.block.children, inside);
      if (n.type !== 'Rule') continue;
      const scoped = n.prelude.children.map((s) => selector(s, inside));
      rule(n.block.children, inside || scoped.includes(true));
    }
  };
  /** Gives back whether some part of the selector was kept to the component. `counted`: a part before it was already. */
  const selector = (s: AST.CSS.ComplexSelector, counted: boolean): boolean => {
    let has = counted;
    for (const part of s.children) has = compound(part, has) || has;
    for (const x of s.children.flatMap((part) => part.selectors)) {
      if (x.type !== 'PseudoClassSelector' || !x.args || !/^(is|where|has|not)$/.test(x.name)) continue;
      // `.a:not(.b)` asks its own element for something, `.a:not(.b .c)` one around it
      for (const inner of x.args.children) if (x.name !== 'not' || inner.children.length > 1) selector(inner, has);
    }
    return has;
  };
  const compound = (part: Relative, counted: boolean): boolean => {
    const { selectors } = part;
    const [first] = selectors;
    for (const x of selectors) {
      if (x.type === 'PseudoClassSelector' && /^host(-context)?$/.test(x.name)) problems.push(`:${x.name}, the element of the component itself, which React does not have`);
      if (x.type === 'PseudoElementSelector' && x.name === 'ng-deep') problems.push('::ng-deep');
      if (x.type === 'PseudoClassSelector' && x.name === 'global') {
        if (x.args) edits.push({ start: x.start, end: x.args.start, text: '' }, { start: x.args.end, end: x.end, text: '' });
        else problems.push(':global over a block');
      }
    }
    const everywhere = first?.type === 'PseudoClassSelector' && first.name === 'global' && selectors.slice(1).every((x) => x.type.startsWith('Pseudo'));
    const stands = selectors.length === 1 && first?.type === 'PseudoClassSelector' && /^(is|where)$/.test(first.name);
    if (everywhere || stands || selectors.some((x) => x.type === 'NestingSelector' || (x.type === 'PseudoClassSelector' && x.name === 'root'))) return false;
    const text = source === 'svelte' && counted ? `:where(${own})` : own;
    const last = selectors.findLast((x) => !x.type.startsWith('Pseudo'));
    if (!last) edits.push({ start: first!.start, end: first!.start, text });
    else if (last.type === 'TypeSelector' && last.name === '*') edits.push({ start: last.start, end: last.end, text });
    else edits.push({ start: last.end, end: last.end, text });
    return true;
  };

  nodes(sheet.children, (n) => {
    if (n.type !== 'Atrule' || !isKeyframes(n)) return;
    const start = css.indexOf(n.prelude, n.start + n.name.length);
    if (n.prelude.startsWith('-global-')) edits.push({ start, end: start + '-global-'.length, text: '' });
    else {
      animations.add(n.prelude.trim());
      edits.push({ start, end: start, text: name('') });
    }
  });
  nodes(sheet.children, (n) => {
    if (n.type !== 'Declaration' || !/^(-\w+-)?animation(-name)?$/i.test(n.property)) return;
    const from = css.indexOf(':', n.start) + 1;
    for (const word of css.slice(from, n.end).matchAll(/[^\s,;(){}]+/g)) if (animations.has(word[0])) edits.push({ start: from + word.index, end: from + word.index, text: name('') });
  });
  rule(sheet.children, false);

  let text = css;
  for (const e of edits.sort((a, b) => b.start - a.start || b.end - a.end)) text = text.slice(0, e.start) + e.text + text.slice(e.end);
  return { css: text, problems: [...new Set(problems)] };
}

const isKeyframes = (n: AST.CSS.Atrule): boolean => /^(-\w+-)?keyframes$/.test(n.name);
