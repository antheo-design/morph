/*
  Faults in converted Angular files (proof-faults.mjs says what they are for): a file is a class with its template between the
  backticks of its decorator. The kinds of faults Angular has of its own, and the faults nobody could notice.
*/
import { parse } from '@babel/parser';
import { another, closing, CODE_KINDS, exportedIn, joinKinds, OTHER_EVENT, pairsOfLines, plant, split, templateParts, within } from './proof-faults.mjs';

/** The parts of an Angular file that hold code, its tags, its texts, and the heads of its blocks. */
function regions(file, code, used) {
  if (!code.includes('@Component(')) {
    const parts = exportedIn(code, used);
    return { script: parts, code: parts, tags: [], texts: [], heads: [], templates: [] };
  }
  const templates = [...code.matchAll(/\n  template: `/g)].map((m) => {
    const from = m.index + m[0].length;
    let to = from;
    while (code[to] !== '`') to += code[to] === '\\' ? 2 : 1;
    return [from, to];
  });
  const classes = [...code.matchAll(/^(?:export )?class \w+ \{\n[\s\S]*?^\}$/gm)].map((m) => [m.index, m.index + m[0].length]);
  const helpers = [...code.matchAll(/^(?:function|const) (\w+)[^\n]*[\s\S]*?(?:^\}(?:;| as const;)?$|;$)/gm)].filter((m) => !/^(?:given|live|elementBox|lazyBox|toPx|toStyle)$/.test(m[1])).map((m) => [m.index, m.index + m[0].length]);
  const types = typesIn(code);
  const parts = [...classes, ...helpers.filter(([from]) => !templates.some(([a, b]) => from > a && from < b))];
  // what stands between the types, in pieces
  const script = parts.flatMap(([from, to]) => {
    const inner = types.filter(([a, b]) => a >= from && b <= to);
    return [...inner, [to, to]].map(([a], i) => [i ? inner[i - 1][1] : from, a]);
  });
  const all = templates.map(([from, to]) => templateParts(code, from, to));
  const tags = all.flatMap((x) => x.tags).map((t) => ({ ...t, isComponent: t.name.startsWith('ui-') || t.attrs.some((a) => /^ui[A-Z]/.test(a.name)) }));
  const bound = tags.flatMap((t) => t.attrs.filter((a) => /^[[(]/.test(a.name) && a.value !== null).map((a) => [a.from, a.to]));
  const inside = (pattern) => within(templates, code, pattern);
  const shown = inside(/\{\{([\s\S]*?)\}\}/g).map(([from, to]) => [from + 2, to - 2]);
  const heads = inside(/@(?:if|else if|for|switch|case) \(/g).map(([from, to, m]) => ({ block: m[0].slice(1, -2), start: from, from: to, to: closing(code, to - 1) })).filter((h) => h.to > 0);
  const lets = inside(/@let (\w+) = ([^;]*);/g).map(([from, to, m]) => [to - 1 - m[2].length, to - 1]);
  // the words of a block are no text of the page
  const texts = all.flatMap((x) => x.texts).flatMap(([from, to]) => {
    const words = code.slice(from, to).replace(/@let [^;]*;|@(?:else|empty|default)\b(?! if)/g, (x) => ' '.repeat(x.length));
    const masked = [...words];
    for (const h of heads) for (let i = Math.max(h.start, from); i <= h.to && i < to; i++) masked[i - from] = ' ';
    return [...masked.join('').matchAll(/\{\{[\s\S]*?\}\}|(?<![\w&])[A-Za-z]{2,}(?![\w;])/g)].filter((m) => !m[0].startsWith('{{')).slice(0, 1).map((m) => [from + m.index, from + m.index + m[0].length]);
  });
  return { script, code: [...script, ...bound, ...shown, ...heads.map((h) => [h.from, h.to]), ...lets], tags, texts, heads, templates };
}

/** Where the types of a file stand, the outermost ones, in the order they are written. */
function typesIn(code) {
  const found = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (/^TS(?:TypeAnnotation|TypeParameter|TypeAliasDeclaration|InterfaceDeclaration)/.test(n.type)) return void found.push([n.start, n.end]);
    // `x as const` is a value with a type after it
    if (/^TS(?:As|Satisfies)Expression$/.test(n.type)) return found.push([n.expression.end, n.end]), walk(n.expression);
    for (const [k, v] of Object.entries(n)) if (k !== 'loc') walk(v);
  };
  walk(parse(code, { sourceType: 'module', plugins: ['typescript', 'decorators-legacy'] }).program);
  return found.sort((a, b) => a[0] - b[0]).filter(([a], i, all) => !all.slice(0, i).some(([, end]) => a < end));
}

const listens = (a) => a.name.startsWith('(') && a.value;
const isValue = (a) => !/^[(#]|^\[?(?:class|className|spreadProps|bindRef|motion\w*|lucideIcon)\]?$|^(?:lucide[A-Z]|ui[A-Z])|^controlled$/.test(a.name);

/** Every place a kind of fault applies in an Angular file. */
const KINDS = joinKinds(
  {
    'handlers swapped': ({ tags }) => {
      const all = tags.flatMap((t) => t.attrs.filter(listens));
      return all.flatMap((a, i) => all.slice(i + 1).filter((b) => b.name === a.name && b.value !== a.value).slice(0, 1).map((b) => [[a.from, a.to, b.value], [b.from, b.to, a.value]]));
    },
    'handler left out': ({ tags }) => tags.flatMap((t) => t.attrs.filter(listens).map((a) => [[a.start, a.end, '']])),
    'another event': ({ tags }) =>
      tags.flatMap((t) => t.attrs.filter(listens).flatMap((a) => {
        const name = a.name.slice(1, -1);
        return OTHER_EVENT[name] ? [[[a.from - 2 - a.name.length, a.from - 2, `(${OTHER_EVENT[name]})`]]] : [];
      })),
    'step left out': ({ tags }) => tags.flatMap((t) => t.attrs.filter(listens).flatMap((a) => (a.value.includes('; ') ? split(a.value.replaceAll('; ', ', ')).map((_, i, all) => [[a.from, a.to, a.value.split('; ').filter((_, j) => j !== i).join('; ')]]) : []))),
    'steps swapped': ({ tags }) => tags.flatMap((t) => t.attrs.filter(listens).flatMap((a) => (a.value.split('; ').length === 2 ? [[[a.from, a.to, a.value.split('; ').reverse().join('; ')]]] : []))),
    'condition turned around': ({ heads, script, text }) => [
      ...heads.filter((h) => /if$/.test(h.block)).map((h) => [[h.from, h.to, `!(${text.slice(h.from, h.to)})`]]),
      ...within(script, text, /\bif \(/g).flatMap(([, to]) => {
        const end = closing(text, to - 1);
        return end < 0 ? [] : [[[to - 1, end + 1, `(!(${text.slice(to, end)}))`]]];
      }),
    ],
    'default changed': (r) => [
      ...within(r.script, r.text, /\b(?:input|model)(?:<[^\n]*?>)?\(('[^']*'|\d+|true|false)\)/g).map(([, to, m]) => [[to - 1 - m[1].length, to - 1, another(m[1])]]),
      ...within(r.code, r.text, /\?\? ('[^']*'|\d+|true|false)/g).map(([, to, m]) => [[to - m[1].length, to, another(m[1])]]),
    ],
    'default left out': (r) => within(r.script, r.text, /\binput\(('[^']*'|\d+|true|false)\)/g).map(([, to, m]) => [[to - 1 - m[1].length, to - 1, '']]),
    'another start': (r) => within(r.script, r.text, /\bsignal(?:<[^\n]*?>)?\(('[^']*'|\d+|true|false|null)\)/g).map(([, to, m]) => [[to - 1 - m[1].length, to - 1, another(m[1])]]),
    'starts anew': (r) =>
      within(r.script, r.text, /\blinkedSignal(?:<[^()]*>)?\(\(\) =>\s*untracked\(/g).flatMap(([, to]) => {
        const end = closing(r.text, to - 1);
        return end < 0 ? [] : [[[to - 'untracked('.length, end + 1, `(${r.text.slice(to, end).trim().replace(/,$/, '')})()`]]];
      }),
    'text changed': ({ texts, text }) => texts.map(([from, to]) => [[from, to, `${text.slice(from, to)}x`]]),
    'attribute left out': ({ tags }) => tags.filter((t) => !t.isComponent).flatMap((t) => t.attrs.filter((a) => isValue(a) || a.name === 'controlled').map((a) => [[a.start, a.end, '']])),
    'attribute changed': ({ tags }) => tags.filter((t) => !t.isComponent).flatMap((t) => t.attrs.filter((a) => /^[a-z]/.test(a.name) && a.value).map((a) => [[a.to, a.to, 'x']])),
    'prop not passed on': ({ tags }) => tags.filter((t) => t.isComponent).flatMap((t) => t.attrs.filter((a) => isValue(a) || /class(?:Name)?\]?$/.test(a.name)).map((a) => [[a.start, a.end, '']])),
    'class left out': (r) => [
      ...r.tags.flatMap((t) => t.attrs.filter((a) => /^class(?:Name)?$/.test(a.name)).map((a) => [[a.from, a.to, a.value.replace(/^\S+\s?/, '')]])),
      ...r.tags.flatMap((t) => t.attrs.filter((a) => /^\[class(?:Name)?\]$/.test(a.name)).flatMap((a) => [...a.value.matchAll(/'([\w:./[\]#%-]+) /g)].map((m) => [[a.from + m.index + 1, a.from + m.index + m[0].length, '']]))),
    ],
    'key changed': ({ heads, text }) =>
      heads.filter((h) => h.block === 'for').flatMap((h) => {
        const m = /track ([^;]+)/.exec(text.slice(h.from, h.to));
        if (!m || /^\s*_key\b/.test(text.slice(h.from, h.to))) return [];
        const at = h.from + m.index + 'track '.length;
        const place = m[1] === '$index' || new RegExp(`let ${m[1]} = \\$index`).test(text.slice(h.from, h.to));
        return [[[at, at + m[1].length, place ? /^\s*(\w+)/.exec(text.slice(h.from))[1] : '$index']]];
      }),
    // a constant is the same key as any other
    'made anew no more': ({ heads, text }) => heads.filter((h) => h.block === 'for' && /^\s*_key of (?!\["[^"]*"\])/.test(text.slice(h.from))).map((h) => [[h.from, h.to, '_key of [1]; track _key']]),
    'cleanup left out': (r) =>
      within(r.script, r.text, /\b(?:onCleanup|this\.destroyRef\.onDestroy|inject\(DestroyRef\)\.onDestroy)\(/g).flatMap(([from, to]) => {
        const end = closing(r.text, to - 1);
        return end < 0 ? [] : [[[from, end + 1, 'void 0']]];
      }),
    'dependency left out': (r) =>
      within(r.script, r.text, /\b(?:afterRenderEffect|effect)\((?:\(\w*\)|\w+) => \{\n((?: +(?:const \w+ = )?this\.[\w.()]+;\n)+) +untracked/g).flatMap(([from, , m]) => {
        const start = from + m[0].indexOf(m[1]);
        return [...m[1].matchAll(/^( +(?:const \w+ = )?)(this\.[^\n]*);$/gm)].map((l) => [[start + l.index + l[1].length, start + l.index + l[1].length + l[2].length, `untracked(() => ${l[2]})`]]);
      }),
    'dependency added': (r) =>
      within(r.script, r.text, /\b(?:afterRenderEffect|effect)\((?:\(\w*\)|\w+) => \{\n((?: +(?:const \w+ = )?this\.[^\n]*;\n)*)(?= +untracked)/g).flatMap(([, to, m]) => {
        const more = [...r.text.matchAll(/ readonly (\w+) = (?:signal|input|linkedSignal)\b/g)].map((x) => x[1]).find((name) => !m[1].includes(`this.${name}(`));
        return more ? [[[to, to, `      this.${more}();\n`]]] : [];
      }),
    'worked out only once': (r) =>
      within(r.script, r.text, /\bcomputed(?:<[^()]*>)?\(/g).flatMap(([from, to]) => {
        const end = closing(r.text, to - 1);
        if (end < 0) return [];
        const names = /import \{([^}]*)\} from '@angular\/core'/.exec(r.text);
        const at = names.index + 'import {'.length;
        return [[...(/\bsignal\b/.test(names[1]) ? [] : [[at, at, ' signal,']]), [from, end + 1, `signal((${r.text.slice(to, end).trim().replace(/,$/, '')})())`]]];
      }),
    'taken once and not live': (r) => [
      ...within(r.script, r.text, /\bget (\w+)\(\) \{\s*return ([^;{}]+);\s*\}/g).map(([from, to, m]) => [[from, to, `${m[1]}: ${m[2]}`]]),
      ...within(r.script, r.text, /\blive\(\{([\s\S]*?)\n +\}\)/g).map(([from, to, m]) => [[from, to, `{${m[1].replace(/: \(\) => /g, ': ')} }`]]),
    ],
    'write before the read': (r) =>
      pairsOfLines(r, 6).flatMap(([a, b]) => {
        const cell = /^this\.(\w+)\.(?:set|update)\(/.exec(b.code)?.[1];
        return cell && a.code.includes(`this.${cell}()`) ? [[[a.from, a.from, `${b.code}\n`], [b.from, b.to, '']]] : [];
      }),
    'rest not handed on': ({ tags }) => tags.flatMap((t) => t.attrs.filter((a) => a.name === '[spreadProps]').map((a) => [[a.start, a.end, '']])),
    'element not known': ({ tags }) => tags.flatMap((t) => t.attrs.filter((a) => a.name.startsWith('#') || a.name === '[bindRef]').map((a) => [[a.start, a.end, '']])),
    'animation left out': ({ tags }) => tags.flatMap((t) => t.attrs.filter((a) => /^\[?motion/.test(a.name)).map((a) => [[a.start, a.end, '']])),
    'directive not listed': (r) =>
      within([[0, r.text.length]], r.text, /\n  imports: \[([^\]]*)\],/g).flatMap(([from, , m]) => {
        const list = split(m[1]);
        const start = from + m[0].indexOf(m[1]);
        return list.map((_, i) => [[start, start + m[1].length, list.filter((_, j) => j !== i).join(', ')]]);
      }),
    'host has a box': (r) => within([[0, r.text.length]], r.text, /\n  host: \{\n    style: 'display: contents',\n  \},/g).map(([from, to]) => [[from, to, '']]),
    'list the other way': ({ heads, text }) => heads.filter((h) => h.block === 'for' && !/^\s*_key of/.test(text.slice(h.from))).map((h) => [[h.from, h.to, text.slice(h.from, h.to).replace(/ of ([\s\S]*?);/, ' of $1.slice().reverse();')]]),
    'another output': (r) => within(r.code, r.text, /\b(\w+)\.emit\(([^()]*)\)/g).filter(([, , m]) => m[2]).map(([from, to, m]) => [[from, to, `${m[1]}.emit()`]]),
  },
  // the shared kinds that look at code a class writes like any other
  Object.fromEntries(['branches swapped', 'another comparison', 'another number', 'another string', 'statements swapped', 'statement left out', 'argument left out', 'not waited for', 'not turned around'].map((k) => [k, CODE_KINDS[k]])),
);

/** Every version of a file with one fault in it. `used` tells which helpers of a file without a template the component calls. */
export function faultsIn(file, code, used = () => true) {
  return plant(file, { ...regions(file, code, used), text: code }, KINDS);
}

/** What the Angular file of a component would have to say to be the same as React; proof-faults-vue.mjs says how these are used. */
export const CORRECTIONS = {};

/** Faults that change nothing anybody can notice, each with the reason. They stay proved, and rightly so. `on` is the line, `now` the line with the fault. */
export const UNNOTICED = [
  {
    kind: 'statements swapped',
    before: /^\w+\.(preventDefault|stopPropagation)\(\);$/,
    after: /^this\.\w+\.(set|update)\((?!.*this\.\w+\.emit)[^\n]*\);$/,
    why: 'Telling the browser to leave an event alone and storing a value do not see each other, and nothing looks in between.',
  },
  {
    kind: 'statements swapped',
    before: /^this\.\w+\.set\((true|false|null|'[^']*')\);$/,
    after: /^(window\.)?clear(Timeout|Interval)\(this\.\w+\);$/,
    why: 'Stopping a timer and storing a constant do not see each other, and nothing looks in between.',
  },
  {
    kind: 'statements swapped',
    before: /^(if \(this\.\w+\) )?(window\.)?clear(Timeout|Interval)\(this\.\w+\);$/,
    after: /^this\.\w+\.set\((true|false|null|'[^']*')\);$/,
    why: 'The same two the other way round.',
  },
  {
    kind: 'statements swapped',
    before: /^const (\w+) = set(Timeout|Interval)\(.*\);$/s,
    after: /^onCleanup\(\(\) => clear(Timeout|Interval)\(\w+\)\);$/,
    why: 'The cleanup is only named here. It runs later, when the timer has its number on both sides.',
  },
  {
    kind: 'statements swapped',
    before: /\.(addEventListener|focus)\(.*\);$/,
    after: /^onCleanup\(\(\) => .*\);$/,
    why: 'The cleanup is only named here and runs later. Listening and moving the focus do not fail, so it is named in any case.',
  },
  {
    ids: ['toast'],
    kind: 'statements swapped',
    before: /^const \w+ = this\.\w+\(\);$/,
    after: /^this\.\w+\(\);$/,
    why: 'Two signals an effect follows are the same two in any order.',
  },
  {
    ids: ['accordion', 'alert', 'badge', 'button', 'dialog', 'pricing-card', 'rating', 'stat-tile'],
    kind: 'default left out',
    before: /^false$/,
    after: /^$/,
    why: 'Without a default the input is undefined, and everything in these files only asks whether it is true.',
  },
  {
    ids: ['range-slider'],
    kind: 'default left out',
    before: /^''$/,
    after: /^$/,
    why: 'The unit is only shown, and Angular shows nothing for undefined.',
  },
  {
    ids: ['dropdown-menu'],
    kind: 'default changed',
    on: /enabled\(\) \?\? true/,
    why: 'The one place that calls this function always gives the third argument.',
  },
  {
    ids: ['dropzone'],
    kind: 'steps swapped',
    before: /^\$event\.preventDefault\(\); \w+\.set\((true|false)\)$/,
    why: 'Telling the browser to leave an event alone and storing a constant do not see each other, and nothing looks in between.',
  },
  {
    ids: ['tag-input', 'search-field'],
    kind: 'attribute left out',
    before: /^controlled$/,
    after: /^$/,
    why: 'Every change of this field is stored as it was typed, so there is never anything to put back.',
  },
  {
    ids: ['search-field'],
    kind: 'dependency added',
    before: /^$/,
    after: /^this\.placeholder\(\);$/,
    why: 'The effect only adds a listener and takes it away again, and doing that once more cannot be noticed (the rule listener-renewed).',
  },
  {
    ids: ['radio-group', 'data-table'],
    kind: 'another event',
    before: /^\(change\)$/,
    after: /^\(input\)$/,
    why: 'A browser fires both on a radio and on a checkbox, one right after the other, for the same clicks.',
  },
];
