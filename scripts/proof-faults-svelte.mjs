/*
  Faults in converted Svelte files (proof-faults.mjs says what they are for): the syntax of a Svelte file, the kinds of
  faults it has of its own, and the faults nobody could notice.
*/
import { another, closing, exportedIn, joinKinds, OTHER_EVENT, plant, split, within, withoutTypes } from './proof-faults.mjs';

/** The parts of a file: scripts, the code between braces, the tags, the blocks and the text. */
function regions(file, code, used) {
  if (!file.endsWith('.svelte')) {
    const parts = exportedIn(code, used);
    return { script: parts, code: parts, tags: [], texts: [], blocks: [] };
  }
  const scripts = [...code.matchAll(/<script[^>]*>\n?([\s\S]*?)<\/script>/g)];
  const script = scripts.flatMap((m) => withoutTypes(code, m.index + m[0].indexOf('>') + 1, m.index + m[0].length - '</script>'.length));
  const from = scripts.length ? scripts.at(-1).index + scripts.at(-1)[0].length : 0;
  const style = code.indexOf('\n<style', from);
  const { tags, texts, blocks } = markup(code, from, style < 0 ? code.length : style);
  const given = tags.flatMap((t) => t.attrs.flatMap((a) => a.code));
  return { script, code: [...script, ...given, ...blocks.map((b) => [b.from, b.to])], tags, texts, blocks };
}

/** Where code that begins at `i` ends: at the bracket that closes what was opened before it. */
function endOfCode(text, i) {
  let depth = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "'" || c === '"') i = text.indexOf(c, i + 1) + 1 || text.length;
    else if (c === '`') i = endOfTemplate(text, i + 1);
    else {
      if (')]}'.includes(c) && !depth--) return i;
      if ('([{'.includes(c)) depth++;
      i++;
    }
  }
  return i;
}
function endOfTemplate(text, i) {
  while (i < text.length && text[i] !== '`') {
    if (text.startsWith('${', i)) i = endOfCode(text, i + 2) + 1;
    else i += text[i] === '\\' ? 2 : 1;
  }
  return i + 1;
}

/**
 * The markup by where it stands: tags with their attributes, blocks (`{#if x}` with the place of x, `{x}` as `shown`), and
 * the text between them. `code` of an attribute are the ranges of it that hold code.
 */
function markup(code, from, to) {
  const [tags, texts, blocks] = [[], [], []];
  let i = from;
  while (i < to) {
    if (code.startsWith('<!--', i)) i = code.indexOf('-->', i) + 3;
    else if (code[i] === '{') {
      const [, mark = '', word = ''] = /^\{([#:@/])?(\w+(?: if)?)?/.exec(code.slice(i, i + 40));
      const end = endOfCode(code, i + 1);
      const start = mark ? i + 2 + word.length : i + 1;
      const kind = mark === '#' || mark === ':' ? word : mark === '@' ? `@${word}` : 'shown';
      if (mark !== '/' && kind !== 'snippet' && code.slice(start, end).trim()) blocks.push({ kind, from: start + /^\s*/.exec(code.slice(start, end))[0].length, to: end });
      i = end + 1;
    } else if (code[i] === '<' && /[\w/]/.test(code[i + 1])) i = tag(code, i, tags);
    else {
      const start = i;
      while (i < to && code[i] !== '{' && !(code[i] === '<' && /[\w/!]/.test(code[i + 1]))) i++;
      texts.push([start, i]);
    }
  }
  return { tags, texts, blocks };
}

function tag(code, start, tags) {
  const closes = code[start + 1] === '/';
  const name = /^<\/?([\w.:-]+)/.exec(code.slice(start, start + 80))[1];
  let i = start + name.length + (closes ? 2 : 1);
  const attrs = [];
  while (!/^\/?>/.test(code.slice(i, i + 2))) {
    const at = i;
    i += /^\s*/.exec(code.slice(i, i + 200))[0].length;
    if (/^\/?>/.test(code.slice(i, i + 2))) break;
    if (code[i] === '{') {
      const end = endOfCode(code, i + 1);
      const written = code.slice(i + 1, end);
      const attr = written.startsWith('...') ? { name: '...', as: 'spread', from: i + 4 } : written.startsWith('@') ? { name: written.split(' ')[0], as: 'code', from: i + 1 + written.indexOf(' ') } : { name: written, as: 'name', from: i + 1 };
      attrs.push({ ...attr, start: at, to: end, end: end + 1, value: code.slice(attr.from, end), code: attr.as === 'name' ? [] : [[attr.from, end]] });
      i = end + 1;
      continue;
    }
    const word = /^[^\s=>/{]+/.exec(code.slice(i, i + 200))[0];
    i += word.length;
    const attr = { name: word, as: 'bare', start: at, from: i, to: i, end: i, value: null, code: [] };
    if (code.startsWith('={', i)) {
      attr.as = 'code';
      [attr.from, attr.to] = [i + 2, endOfCode(code, i + 2)];
      attr.code = [[attr.from, attr.to]];
    } else if (code.startsWith('="', i)) {
      attr.as = 'text';
      attr.from = attr.to = i + 2;
      while (code[attr.to] !== '"') {
        if (code[attr.to] === '{') {
          const end = endOfCode(code, attr.to + 1);
          attr.code.push([attr.to + 1, end]);
          attr.to = end;
        }
        attr.to++;
      }
    }
    if (attr.as !== 'bare') [attr.value, attr.end] = [code.slice(attr.from, attr.to), attr.to + 1];
    i = attr.end;
    attrs.push(attr);
  }
  if (!closes) tags.push({ name, attrs, start, isComponent: /^[A-Z]|\./.test(name) });
  return code.indexOf('>', i) + 1;
}

/** `{#each list as item, i (key)}` by its parts; null for an `each` without a name for the item. */
function eachParts(text, { from, to }) {
  const head = text.slice(from, to);
  const as = head.lastIndexOf(' as ');
  if (as < 0) return null;
  const [, item, index, key] = /^(\w+|\{[^}]*\}|\[[^\]]*\])(?:, (\w+))?(?: \(([\s\S]*)\))?$/.exec(head.slice(as + 4).trim()) ?? [];
  return item ? { list: head.slice(0, as), item, index, key } : null;
}

/** The calls a pattern begins, from their first letter to the bracket that closes them. */
const calls = (r, pattern) =>
  within(r.script, r.text, pattern).flatMap(([from, to]) => {
    const end = closing(r.text, to - 1);
    return end < 0 ? [] : [{ from, open: to - 1, end }];
  });
const EFFECT = /\$effect(?:\.pre)?\(/g;

const isEvent = (a) => /^on[a-zA-Z]/.test(a.name);
const isMotion = (a) => /^(?:use|in|out|transition|animate):/.test(a.name);
const isPlain = (a) => !isEvent(a) && !isMotion(a) && !/^(?:class|\.\.\.|@.*|bind:this)$/.test(a.name);
const all = ({ tags }, wanted) => tags.flatMap((t) => t.attrs.filter((a) => wanted(a, t)));
const gone = (a) => [[a.start, a.end, '']];

const KINDS = joinKinds({
  /** two elements run each other's handler */
  'handlers swapped': (r) => {
    const handlers = all(r, (a) => isEvent(a) && a.as === 'code');
    return handlers.flatMap((a, i) => handlers.slice(i + 1).filter((b) => b.name === a.name && b.value !== a.value).slice(0, 1).map((b) => [[a.from, a.to, b.value], [b.from, b.to, a.value]]));
  },
  'handler left out': (r) => all(r, isEvent).map(gone),
  'another event': (r) =>
    all(r, (a, t) => !t.isComponent && isEvent(a) && OTHER_EVENT[a.name.slice(2)]).map((a) =>
      a.as === 'name' ? [[a.from - 1, a.end, `on${OTHER_EVENT[a.name.slice(2)]}={${a.name}}`]] : [[a.from - 2 - a.name.length, a.from - 2, `on${OTHER_EVENT[a.name.slice(2)]}`]],
    ),
  'condition turned around': ({ blocks, text }) => blocks.filter((b) => b.kind === 'if' || b.kind === 'else if').map((b) => [[b.from, b.to, `!(${text.slice(b.from, b.to)})`]]),
  'another start': (r) => within(r.script, r.text, /\$(?:state(?:\.raw)?|bindable)(?:<[^\n]*?>)?\(('[^']*'|\d+|true|false|null)\)/g).map(([, to, m]) => [[to - 1 - m[1].length, to - 1, another(m[1])]]),
  'state that is no state': (r) => within(r.script, r.text, /\$state(?:\.raw)?(?:<[^\n]*?>)?(?=\()/g).map(([from, to]) => [[from, to, '']]),
  'text changed': ({ texts, text }) =>
    texts.flatMap(([from, to]) => {
      const m = /[A-Za-z]{2,}/.exec(text.slice(from, to));
      return m ? [[[from + m.index, from + m.index + m[0].length, `${m[0]}x`]]] : [];
    }),
  'attribute left out': (r) => all(r, (a, t) => !t.isComponent && isPlain(a)).map(gone),
  'attribute changed': (r) => all(r, (a, t) => !t.isComponent && a.as === 'text' && a.value && !a.code.length).map((a) => [[a.to, a.to, 'x']]),
  'prop not passed on': (r) => all(r, (a, t) => t.isComponent && (isPlain(a) || a.name === 'class')).map(gone),
  'bound one way': (r) => all(r, (a) => /^bind:(?!this$)/.test(a.name) && a.as === 'code').map((a) => [[a.from - 2 - a.name.length, a.from - 2, a.name.slice(5)]]),
  'animation left out': (r) => [
    ...all(r, isMotion).map(gone),
    // one prop of it: `animate`, `exit`, `transition`
    ...all(r, (a) => isMotion(a) && /^\s*\{[\s\S]*\}\s*$/.test(a.value ?? '')).flatMap((a) => {
      const [open, end] = [a.from + a.value.indexOf('{') + 1, a.from + a.value.lastIndexOf('}')];
      const parts = split(r.text.slice(open, end));
      return parts.map((_, i) => [[open, end, ` ${parts.filter((_, j) => j !== i).join(', ')} `]]);
    }),
  ],
  'class left out': (r) => [
    ...all(r, (a) => a.name === 'class' && a.as === 'text').map((a) => [[a.from, a.to, a.value.replace(/^\S+\s?/, '')]]),
    ...all(r, (a) => a.name === 'class' && a.as === 'code').flatMap((a) => [...a.value.matchAll(/'([\w:./[\]#%-]+) /g)].map((m) => [[a.from + m.index + 1, a.from + m.index + m[0].length, '']])),
  ],
  'key changed': ({ blocks, text }) =>
    blocks.flatMap((b) => {
      if (b.kind === 'key') return [[[b.from, b.to, '0']]];
      const e = b.kind === 'each' ? eachParts(text, b) : null;
      if (!e?.key || e.key === e.index) return [];
      const at = e.index ?? 'place';
      return [[[b.from, b.to, `${e.list} as ${e.item}, ${at} (${at})`]]];
    }),
  'list the other way': ({ blocks, text }) =>
    blocks.flatMap((b) => {
      const e = b.kind === 'each' ? eachParts(text, b) : null;
      return e ? [[[b.from, b.from + e.list.length, `[...${e.list}].reverse()`]]] : [];
    }),
  'cleanup left out': (r) =>
    calls(r, /(?:\$effect(?:\.pre)?|\bonMount)\(/g).flatMap(({ from, end }) =>
      within([[from, end]], r.text, /\breturn (?:\w+ \? )?\(\) =>/g).map(([start, to]) => {
        const body = /^\s*\{/.exec(r.text.slice(to, end));
        const last = body ? closing(r.text, to + body[0].length - 1) + 1 : to + r.text.slice(to, end).search(/;\n/);
        return [[start, last, 'return undefined']];
      }),
    ).concat(calls(r, /\bonDestroy\(/g).map(({ from, end }) => [[from, end + 1, 'void 0']])),
  /** what an effect of React lists stands in the output as statements that only read, before `untrack` */
  'dependency left out': (r) => calls(r, EFFECT).flatMap(({ from, end }) => within([[from, end]], r.text, /(?<=\n)[ \t]*(?!return\b)[\w$][^\n()]*;(?=\n)/g).filter(([, , m]) => !/ = |\+\+|--|^\s*(?:const|let) /.test(m[0])).map(([a, b]) => [[a, b, '']])),
  'follows more than it lists': (r) => calls(r, /\buntrack\(/g).map(({ from, open, end }) => [[from, open, ''], [end + 1, end + 1, '()']]),
  'another moment': (r) => within(r.script, r.text, EFFECT).map(([from, to, m]) => [[from, to, m[0] === '$effect(' ? '$effect.pre(' : '$effect(']]),
  'worked out only once': (r) => [
    ...calls(r, /\$derived(?:<[^\n]*?>)?\(/g).map(({ from, open }) => [[from, open, '']]),
    ...calls(r, /\$derived\.by(?:<[^\n]*?>)?\(/g).map(({ from, open, end }) => [[from, open, ''], [end + 1, end + 1, '()']]),
  ],
  'rest not handed on': (r) => all(r, (a) => a.name === '...').map(gone),
  'element not known': (r) => all(r, (a) => a.name === 'bind:this').map(gone),
});

/** Every version of a file with one fault in it. `used` tells which helpers of a file without markup the component calls. */
export function faultsIn(file, code, used = () => true) {
  const state = [...code.matchAll(/\blet (\w+) = \$state\b/g)].map((m) => m[1]);
  const cells = { cellsIn: (s) => state.filter((c) => new RegExp(`(?<![\\w.])${c}\\b`).test(s)), writes: (cell) => `(?<![\\w.])${cell} = ` };
  return plant(file, { ...regions(file, code, used), text: code, ...cells }, KINDS);
}

/** What the Svelte file of a component would have to say to be the same as React; see the one for Vue. */
export const CORRECTIONS = {};

/** Faults that change nothing anybody can notice, each with the reason. They stay proved, and rightly so. `on` is the line, `now` the line with the fault. */
export const UNNOTICED = [
  {
    kind: 'statements swapped',
    before: /^\w+\.(preventDefault|stopPropagation)\(\);$/,
    after: /^\w+ = (?!.*[\w\])?]\()[^\n]*;$/,
    why: 'Telling the browser to leave an event alone and storing a value do not see each other, and nothing looks in between.',
  },
  {
    ids: ['search-field'],
    kind: 'dependency left out',
    before: /^shortcut;$/,
    why: 'The listener reads the newest `shortcut` when a key is pressed, so it need not be added again for another one.',
  },
  {
    kind: 'another start',
    on: /\$bindable\(null\)/,
    why: 'Svelte puts the element in the place of this before anything could read it, and a parent that gives a variable of its own is not given the default.',
  },
  {
    ids: ['dialog', 'tag-input', 'particle-field', 'range-slider'],
    kind: 'state that is no state',
    before: /^\$state<HTML\w+ \| null>$/,
    after: /^$/,
    why: 'Only code that follows nothing reads this element (inside untrack, and when something is clicked or dragged), so a plain variable holds it as well.',
  },
  {
    ids: ['checkbox'],
    kind: 'follows more than it lists',
    before: /^untrack$/,
    why: 'The one more thing it would follow is the element, which is there from the first run on until the component goes.',
  },
  {
    ids: ['segmented-control', 'dropdown-menu', 'search-field'],
    kind: 'follows more than it lists',
    before: /^untrack$/,
    why: 'Everything this effect reads is listed above it already, so there is nothing more to follow.',
  },
  {
    kind: 'statements swapped',
    before: /^let (\w+)(: [^=]+)? = undefined;$/,
    after: /^onMount\(\(\) => \(\) => (window\.)?clear(Timeout|Interval)\(\w+\)\);$/,
    why: 'What stops the timer is only named here and runs when the component goes, long after the variable is there.',
  },
  {
    kind: 'statements swapped',
    before: /^\w+ = (true|false|null|'[^']*');$/,
    after: /^(if \(\w+\) )?(window\.)?clear(Timeout|Interval)\(\w+\);$/,
    why: 'Stopping a timer and storing a constant do not see each other, and nothing looks in between.',
  },
  {
    kind: 'statements swapped',
    before: /^(if \(\w+\) )?(window\.)?clear(Timeout|Interval)\(\w+\);$/,
    after: /^\w+ = (true|false|null|'[^']*');$/,
    why: 'The same two the other way round.',
  },
  {
    ids: ['particle-field'],
    kind: 'statements swapped',
    before: /^\w+ = \w+\.\w+;$/,
    after: /^\w+ = \w+\.\w+;$/,
    why: 'Two variables that take one member each of the same measurement do not see each other.',
  },
  {
    ids: ['radio-group', 'data-table'],
    kind: 'another event',
    before: /^onchange$/,
    after: /^oninput$/,
    why: 'A browser fires `input` and right after it `change` whenever somebody ticks a box or picks a radio, and never one alone.',
  },
  {
    ids: ['range-slider'],
    kind: 'statements swapped',
    before: /^const \w+ = \w+;$/,
    after: /^event\.currentTarget\.setPointerCapture\(event\.pointerId\);$/,
    why: 'The browser only notes who gets the next moves of the pointer and runs no code of the page, so a prop read just before or just after is the same.',
  },
  {
    ids: ['rating'],
    kind: 'key changed',
    before: /as _, i \(i \+ 1\)$/,
    after: /as _, i \(i\)$/,
    why: 'The key is the place of the star with one added. The place alone tells the same stars apart.',
  },
  {
    ids: ['rating'],
    kind: 'another number',
    now: /^\}\) as _, i \(i \+ 2\)\}/,
    why: 'The key is the place of the star with something added, and how much makes no difference.',
  },
  {
    ids: ['expandable-card', 'tabs'],
    kind: 'animation left out',
    before: /^(use:motionAction=\{\{\s*)?transition: \{/,
    why: 'This action is only told how a move to a new place goes, and has nothing to play itself. The action that does the move is told the same beside it.',
  },
  {
    ids: ['toast', 'search-field'],
    kind: 'another moment',
    before: /^\$effect\($/,
    after: /^\$effect\.pre\($/,
    why: 'This effect only starts a timer, and reads nothing of the page: before or after the page is written is the same moment to it.',
  },
];
