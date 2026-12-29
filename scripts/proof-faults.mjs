/*
  Faults for scripts/proof-benchmark.mjs: each one changes one thing in the text of a converted file, the way a converter
  could get it wrong. They work on text on purpose. Nothing here knows the neutral form, the readers or the rules of the
  proof, so it cannot leave out what they do not see.

  This file has what every framework shares: finding places in a text, and the kinds of faults that JavaScript itself allows.
  proof-faults-vue.mjs, proof-faults-svelte.mjs and proof-faults-angular.mjs know the syntax of their framework, its own kinds,
  and which faults nobody could notice.

  A file is given to the kinds as `r`: its `text`, and as ranges [from, to] the parts that are `script` and those that are
  `code` (the script and the code in the markup). `writes(cell)` is the pattern of a write to a piece of state, and
  `cellsIn(code)` names the state a piece of code reads.
*/

/** A script without its types, which nothing at run time knows of. */
export function withoutTypes(code, from, to) {
  const out = [];
  let at = from;
  for (const m of code.slice(from, to).matchAll(/^(?:export )?(?:type \w+[^=\n]*= [\s\S]*?;$(?!\n[ }])|interface [\s\S]*?^\}$|const \w+(?=: [\s\S]*? = )[\s\S]*? = )/gm)) {
    out.push([at, from + m.index]);
    at = from + m.index + m[0].length;
  }
  return [...out, [at, to]];
}

/** The functions and constants a file without markup exports, without those nobody here calls: these can say what they like. */
export const exportedIn = (code, used) =>
  [...code.matchAll(/^export (?:async )?(?:function|const) (\w+)[\s\S]*?^(?:\}|\};)$/gm)].filter((m) => used(m[1])).map((m) => [m.index, m.index + m[0].length]);

/** Where the bracket that opens at `at` closes. */
export function closing(code, at) {
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const open = [];
  for (let i = at; i < code.length; i++) {
    const c = code[i];
    if (c === "'" || c === '`' || c === '"') {
      const end = code.indexOf(c, i + 1);
      if (end < 0) return -1;
      i = end;
    } else if (pairs[c]) open.push(pairs[c]);
    else if (c === open.at(-1) && open.pop() && !open.length) return i;
  }
  return -1;
}

export const OTHER_EVENT = { click: 'dblclick', input: 'change', change: 'input', keydown: 'keyup', pointerdown: 'pointerup', pointermove: 'pointerdown', pointerup: 'pointerdown', focus: 'blur', blur: 'focus', focusin: 'focusout', focusout: 'focusin', mouseenter: 'mouseleave', mouseleave: 'mouseenter', dragover: 'dragleave', dragleave: 'dragover', drop: 'dragend', submit: 'reset' };

const isDoing = (s) => /^(?:await )?[\w.]+(?:\?\.)?(?:\(| = )/.test(s) && !/^(?:import|return|const|let)\b/.test(s);

export function another(value) {
  if (value === 'true') return 'false';
  if (value === 'false') return 'true';
  if (value === 'null') return "'x'";
  if (/^\d/.test(value)) return String(Number(value) + 1);
  return value === "''" ? "'x'" : `${value.slice(0, -1)}x'`;
}

/** The tags of a Vue or Angular template with their attributes, and the text between them, by where they stand. */
export function templateParts(code, from, to) {
  const tags = [];
  const texts = [];
  let i = from;
  while (i < to) {
    if (code[i] !== '<' || !/[\w/]/.test(code[i + 1])) {
      const end = nextTag(code, i, to);
      texts.push([i, end]);
      i = end;
      continue;
    }
    const start = i;
    const closes = code[i + 1] === '/';
    const name = /^<\/?([\w.-]+)/.exec(code.slice(i, i + 80))[1];
    i += name.length + (closes ? 2 : 1);
    const attrs = [];
    while (!/^\/?>/.test(code.slice(i, i + 2))) {
      const gap = /^\s+/.exec(code.slice(i, i + 200));
      const at = i;
      if (gap) i += gap[0].length;
      const m = /^[^\s=>/]+/.exec(code.slice(i, i + 200));
      if (!m) continue;
      const attr = { name: m[0], value: null, start: at, from: 0, to: 0, end: 0 };
      i += m[0].length;
      if (code.startsWith('="', i)) {
        attr.from = i + 2;
        attr.to = code.indexOf('"', attr.from);
        attr.value = code.slice(attr.from, attr.to);
        i = attr.to + 1;
      }
      attr.end = i;
      attrs.push(attr);
    }
    i += code[i] === '/' ? 2 : 1;
    if (!closes) tags.push({ name, attrs, start, isComponent: /^[A-Z]|\.|^component$/.test(name) });
  }
  return { tags, texts };
}
function nextTag(code, i, to) {
  for (let at = i; at < to; at++) {
    if (code.startsWith('{{', at)) at = code.indexOf('}}', at) + 1;
    else if (code[at] === '<' && /[\w/]/.test(code[at + 1])) return at;
  }
  return to;
}

/** What a pattern finds inside the given parts of a text. */
export function within(parts, text, pattern) {
  return parts.flatMap(([from, to]) => [...text.slice(from, to).matchAll(pattern)].map((m) => [from + m.index, from + m.index + m[0].length, m]));
}

/** Whether a place is inside a quoted string of its line. */
function inString(text, at) {
  const line = text.slice(text.lastIndexOf('\n', at) + 1, at);
  return (line.match(/'/g)?.length ?? 0) % 2 === 1 || (line.match(/`/g)?.length ?? 0) % 2 === 1;
}

/** Whether a place stands in a comment, where a change is none. */
function inComment(text, at) {
  const line = text.slice(text.lastIndexOf('\n', at - 1) + 1, at);
  return /^\s*\/\//.test(line) || text.lastIndexOf('/*', at) > text.lastIndexOf('*/', at);
}

export function split(list) {
  const out = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < list.length; i++) {
    if ('([{'.includes(list[i])) depth++;
    else if (')]}'.includes(list[i])) depth--;
    else if (list[i] === ',' && !depth) {
      out.push(list.slice(from, i).trim());
      from = i + 1;
    }
  }
  return [...out, list.slice(from).trim()].filter(Boolean);
}

/** Statements that stand on a line of their own, inside code. */
function lines(r) {
  return within(r.code, r.text, /(?<=\n)([ \t]*)([^\s/}{][^\n]*;)(?=\n|$)/g)
    .map(([from, to, m]) => ({ from: from + m[1].length, to, code: m[2], indent: m[1].length }))
    .filter((l) => balanced(l.code));
}
const balanced = (s) => ['()', '[]', '{}'].every(([a, b]) => s.split(a).length === s.split(b).length);

/** Two statements of one block, the second at most `far` lines below the first. */
export function pairsOfLines(r, far = 1) {
  const all = lines(r);
  const out = [];
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j <= i + far && j < all.length; j++) {
      const between = r.text.slice(all[i].to, all[j].from);
      if (all[j].indent !== all[i].indent || between.split('\n').some((l) => l.trim() && l.length - l.trimStart().length < all[i].indent) || (far === 1 && between.trim())) break;
      out.push([all[i], all[j]]);
    }
  }
  return out;
}

/** Every place a kind of fault applies in code: what is replaced, by what. */
export const CODE_KINDS = {
  'condition turned around': (r) =>
    within(r.script, r.text, /\bif \(/g).flatMap(([from, to]) => {
      const end = closing(r.text, to - 1);
      return end < 0 ? [] : [[[to - 1, end + 1, `(!(${r.text.slice(to, end)}))`]]];
    }),
  'branches swapped': (r) => within(r.code, r.text, /\? ('[^']*'|[\w.]+) : ('[^']*'|[\w.]+)(?=[\s,)};\]"]|$)/g).map(([from, to, m]) => [[from, to, `? ${m[2]} : ${m[1]}`]]),
  'another comparison': (r) => [
    ...within(r.code, r.text, / (===|!==) /g).map(([from, to, m]) => [[from, to, m[1] === '===' ? ' !== ' : ' === ']]),
    ...within(r.code, r.text, / (<|>|<=|>=) (?=[\w(])/g).map(([from, to, m]) => [[from, to, ` ${{ '<': '<=', '>': '>=', '<=': '<', '>=': '>' }[m[1]]} `]]),
    ...within(r.code, r.text, / (&&|\|\|) /g).map(([from, to, m]) => [[from, to, m[1] === '&&' ? ' || ' : ' && ']]),
  ],
  'default changed': (r) =>
    within(r.code, r.text, /(?:^|[{,\n]) *\w+(?:: \w+)? = ('[^']*'|\d+|true|false)(?=,| \}|,?\n)|\?\? ('[^']*'|\d+|true|false)/g).map(([, to, m]) => {
      const value = m[1] ?? m[2];
      return [[to - value.length, to, another(value)]];
    }),
  'another number': (r) => within(r.code, r.text, /(?<![\w.'#$-])\d+(?:\.\d+)?(?![\w'%])/g).filter(([from]) => !inString(r.text, from)).map(([from, to, m]) => [[from, to, another(m[0])]]),
  'another string': (r) => within(r.code, r.text, /(?:===|!==|\(|return|:|,) '([^']+)'(?=[\s);,}])/g).map(([from, to, m]) => [[to - m[1].length - 1, to - 1, `${m[1]}x`]]),
  'taken once and not live': (r) =>
    within(r.script, r.text, /\bget (\w+)\(\) \{\s*return ([^;{}]+);\s*\}/g).map(([from, to, m]) => [[from, to, `${m[1]}: ${m[2]}`]]),
  'statements swapped': (r) => pairsOfLines(r).filter(([a, b]) => isDoing(a.code) || isDoing(b.code)).map(([a, b]) => [[a.from, a.to, b.code], [b.from, b.to, a.code]]),
  'write before the read': (r) =>
    pairsOfLines(r, 6).flatMap(([a, b]) => {
      const cell = /^([\w.]+?)(?:\.value)? = /.exec(b.code)?.[1];
      if (!cell || !new RegExp(`(?<![\\w.])${cell}\\b`).test(a.code)) return [];
      return [[[a.from, a.from, `${b.code}\n`], [b.from, b.to, '']]];
    }),
  'read again after the write': (r) =>
    within(r.code, r.text, /const (\w+) = ([^;\n]+);/g).flatMap(([, to, m]) => {
      const rest = r.text.slice(to, to + 400);
      const write = r.cellsIn(m[2]).map((c) => new RegExp(`${r.writes(c)}[^\\n]*\\b${m[1]}\\b[^\\n]*;`).exec(rest)).find(Boolean);
      if (!write) return [];
      const after = rest.slice(write.index + write[0].length);
      const later = new RegExp(`(?<![\\w.])${m[1]}\\b`).exec(after);
      const at = to + write.index + write[0].length + (later?.index ?? 0);
      return later ? [[[at, at + m[1].length, `(${m[2]})`]]] : [];
    }),
  'statement left out': (r) => lines(r).filter((l) => isDoing(l.code)).map((l) => [[l.from, l.to, '']]),
  'argument left out': (r) => lines(r).flatMap((l) => {
    const m = /^([\w.]+(?:\?\.)?\()([\w.]+)\);$/.exec(l.code);
    return m ? [[[l.from, l.to, `${m[1]});`]]] : [];
  }),
  'not waited for': (r) => within(r.script, r.text, /\bawait /g).map(([from, to]) => [[from, to, '']]),
  'not turned around': (r) => within(r.code, r.text, /(?<![\w!)=])!(?=[\w(])/g).map(([from, to]) => [[from, to, '']]),
};

/** Both sets of kinds as one; a kind both have finds its places in either way. */
export function joinKinds(own, shared = CODE_KINDS) {
  const out = { ...own };
  for (const [kind, find] of Object.entries(shared)) out[kind] = own[kind] ? (r) => [...own[kind](r), ...find(r)] : find;
  return out;
}

/** Every version of a file with one fault in it: the kind, the line, what stood there and what stands there now. */
export function plant(file, r, kinds) {
  const code = r.text;
  const out = [];
  const met = new Set([code]);
  for (const [kind, find] of Object.entries(kinds)) {
    for (const edits of find(r)) {
      if (inComment(code, edits[0][0])) continue;
      const changed = [...edits].sort((a, b) => b[0] - a[0]).reduce((s, [from, to, text]) => s.slice(0, from) + text + s.slice(to), code);
      if (met.has(changed)) continue;
      met.add(changed);
      const [from, to, text] = edits[0];
      const short = (s) => s.replace(/\s+/g, ' ').trim().slice(0, 140);
      const line = code.slice(0, from).split('\n').length + (/^\s*\n/.test(code.slice(from, to)) ? 1 : 0);
      out.push({ kind, file, line, on: code.split('\n')[line - 1].trim(), now: (changed.split('\n')[line - 1] ?? '').trim(), before: short(code.slice(from, to)), after: short(text), code: changed });
    }
  }
  return out;
}
