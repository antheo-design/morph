/*
  Faults in converted Vue files (proof-faults.mjs says what they are for): the syntax of a Vue file, the kinds of faults it
  has of its own, and the faults nobody could notice.
*/
import { another, closing, exportedIn, joinKinds, OTHER_EVENT, plant, split, templateParts, within, withoutTypes } from './proof-faults.mjs';

/** The parts of a file that hold code: scripts, bound attributes, `{{ … }}`; strings in them are looked at by the kinds that want them. */
function regions(file, code, used) {
  if (!file.endsWith('.vue')) {
    const parts = exportedIn(code, used);
    return { script: parts, code: parts, tags: [], texts: [] };
  }
  const script = [...code.matchAll(/<script[^>]*>\n?([\s\S]*?)<\/script>/g)].flatMap((m) => withoutTypes(code, m.index + m[0].indexOf('>') + 1, m.index + m[0].length - '</script>'.length));
  const from = code.indexOf('\n<template>') + 1;
  const to = code.lastIndexOf('</template>');
  if (!from) return { script, code: script, tags: [], texts: [] };
  const { tags, texts } = templateParts(code, from + '<template>'.length, to);
  const bound = tags.flatMap((t) => t.attrs.filter((a) => /^[:@v]/.test(a.name) && a.value !== null).map((a) => [a.from, a.to]));
  const shown = [...code.slice(from, to).matchAll(/\{\{([\s\S]*?)\}\}/g)].map((m) => [from + m.index + 2, from + m.index + m[0].length - 2]);
  return { script, code: [...script, ...bound, ...shown], tags, texts };
}

const KINDS = joinKinds({
  /** two elements run each other's handler */
  'handlers swapped': ({ tags }) => {
    const all = tags.flatMap((t) => t.attrs.filter((a) => a.name.startsWith('@') && a.value));
    return all.flatMap((a, i) => all.slice(i + 1).filter((b) => b.name === a.name && b.value !== a.value).slice(0, 1).map((b) => [[a.from, a.to, b.value], [b.from, b.to, a.value]]));
  },
  'handler left out': ({ tags }) => tags.flatMap((t) => t.attrs.filter((a) => a.name.startsWith('@')).map((a) => [[a.start, a.end, '']])),
  'another event': ({ tags }) =>
    tags.flatMap((t) => t.attrs.flatMap((a) => {
      const [, name, rest] = /^@(\w+)(.*)$/.exec(a.name) ?? [];
      return OTHER_EVENT[name] ? [[[a.from - 2 - a.name.length, a.from - 2, `@${OTHER_EVENT[name]}${rest}`]]] : [];
    })),
  'event goes on': ({ tags }) => tags.flatMap((t) => t.attrs.filter((a) => /^@.*\.\w+/.test(a.name)).map((a) => [[a.from - 2 - a.name.length, a.from - 2, a.name.replace(/\.\w+$/, '')]])),
  'condition turned around': ({ tags }) => tags.flatMap((t) => t.attrs.filter((a) => /^v-(else-)?if$|^v-show$/.test(a.name)).map((a) => [[a.from, a.to, `!(${a.value})`]])),
  'another start': (r) => within(r.script, r.text, /\bref(?:<[^\n]*?>)?\(('[^']*'|\d+|true|false|null)\)/g).map(([, to, m]) => [[to - 1 - m[1].length, to - 1, another(m[1])]]),
  'text changed': ({ texts, text }) =>
    texts.flatMap(([from, to]) => {
      const m = /(?<![\w{])[A-Za-z]{2,}(?![^{]*\}\})/.exec(text.slice(from, to));
      return m ? [[[from + m.index, from + m.index + m[0].length, `${m[0]}x`]]] : [];
    }),
  'attribute left out': ({ tags }) => tags.filter((t) => !t.isComponent).flatMap((t) => t.attrs.filter(isPlain).map((a) => [[a.start, a.end, '']])),
  'attribute changed': ({ tags }) => tags.filter((t) => !t.isComponent).flatMap((t) => t.attrs.filter((a) => /^[a-z]/.test(a.name) && !/^v-|^ref$/.test(a.name) && a.value).map((a) => [[a.to, a.to, 'x']])),
  'prop not passed on': ({ tags }) => tags.filter((t) => t.isComponent).flatMap((t) => t.attrs.filter((a) => isPlain(a) || /^:?class$/.test(a.name)).map((a) => [[a.start, a.end, '']])),
  'class left out': (r) => [
    ...r.tags.flatMap((t) => t.attrs.filter((a) => a.name === 'class').map((a) => [[a.from, a.to, a.value.replace(/^\S+\s?/, '')]])),
    ...r.tags.flatMap((t) => t.attrs.filter((a) => a.name === ':class').flatMap((a) => [...a.value.matchAll(/'([\w:./[\]#%-]+) /g)].map((m) => [[a.from + m.index + 1, a.from + m.index + m[0].length, '']]))),
  ],
  'key changed': ({ tags, text }) =>
    tags.flatMap((t) => {
      const [loop, key] = [t.attrs.find((a) => a.name === 'v-for'), t.attrs.find((a) => a.name === ':key')];
      if (!key) return [];
      const m = loop && /^\s*(?:\((\w+)(?:, (\w+))?\)|(\w+|\{[^}]*\}))(?= in )/.exec(loop.value);
      if (!m) return [[[key.start, key.end, '']]];
      const at = m[2] ?? 'place';
      return [m[2] ? [[key.from, key.to, at]] : [[loop.from, loop.from + m[0].length, `(${m[1] ?? m[3]}, place)`], [key.from, key.to, at]]].filter(() => text.slice(key.from, key.to) !== at);
    }),
  'cleanup left out': (r) =>
    within(r.script, r.text, /\b(?:onCleanup|onUnmounted|onBeforeUnmount|onScopeDispose)\(/g).flatMap(([from, to]) => {
      const end = closing(r.text, to - 1);
      return end < 0 ? [] : [[[from, end + 1, 'void 0']]];
    }),
  'dependency left out': (r) =>
    within(r.script, r.text, /\bwatch\(\s*/g).flatMap(([, to]) => {
      if (r.text[to] !== '[') {
        const end = r.text.slice(to).search(/,\s*(?:async )?(?:\(|\w+ =>)/) + to;
        return end < to ? [] : [[[to, end, '() => 0']]];
      }
      const end = closing(r.text, to);
      const parts = split(r.text.slice(to + 1, end));
      return parts.map((_, i) => [[to + 1, end, parts.filter((_, j) => j !== i).join(', ')]]);
    }),
  'worked out only once': (r) =>
    within(r.script, r.text, /\bcomputed(?:<[^()]*>)?\(/g).flatMap(([from, to]) => {
      const end = closing(r.text, to - 1);
      if (end < 0) return [];
      const names = /import \{([^}]*)\} from 'vue'/.exec(r.text);
      const hasRef = names && /\bref\b/.test(names[1]);
      const at = names ? names.index + 'import {'.length : 0;
      return [[...(hasRef || !names ? [] : [[at, at, ' ref,']]), [from, end + 1, `ref((${r.text.slice(to, end).trim().replace(/,$/, '')})())`]]];
    }),
  'option left out': (r) => within(r.script, r.text, /\n\s*(?:immediate: true|flush: '\w+'|deep: true|once: true|passive: \w+),?(?=\n)/g).map(([from, to]) => [[from, to, '']]),
  'rest not handed on': ({ tags }) => tags.flatMap((t) => t.attrs.filter((a) => a.name === 'v-bind').map((a) => [[a.start, a.end, '']])),
  'element not known': ({ tags }) => tags.flatMap((t) => t.attrs.filter((a) => /^:?ref$/.test(a.name)).map((a) => [[a.start, a.end, '']])),
  'list the other way': ({ tags }) => tags.flatMap((t) => t.attrs.filter((a) => a.name === 'v-for').map((a) => [[a.from, a.to, a.value.replace(/ in ([\s\S]*?)(\s*)$/, ' in [...$1].reverse()$2')]])),
});

const isPlain = (a) => !/^(@|v-|#|ref$|:ref$|:?key$|:?class$)/.test(a.name);

/** Every version of a file with one fault in it. `used` tells which helpers of a file without markup the component calls. */
export function faultsIn(file, code, used = () => true) {
  const cells = { cellsIn: (s) => [...s.matchAll(/(\w+)\.value/g)].map((x) => x[1]), writes: (cell) => `\\b${cell}\\.value = ` };
  return plant(file, { ...regions(file, code, used), text: code, ...cells }, KINDS);
}

/**
 * What the Vue file of a component would have to say to be the same as React, where the compiler of today writes
 * something else. Faults are planted in the corrected file: in one that is not proved anyway nothing could be missed. A
 * correction that is no longer found in the file is one the compiler does not need any more. None is left. Of the four files
 * that differ, three have a field that keeps what was typed, and the form has no words for a Vue field that takes it back;
 * in toast the list makes no new function where React does.
 */
export const CORRECTIONS = {};

/** Faults that change nothing anybody can notice, each with the reason. They stay proved, and rightly so. `on` is the line, `now` the line with the fault. */
export const UNNOTICED = [
  {
    kind: 'statements swapped',
    before: /^\w+\.(preventDefault|stopPropagation)\(\);$/,
    after: /^\w+\.value = (?!.*[\w\])?]\()[^\n]*;$/,
    why: 'Telling the browser to leave an event alone and storing a value do not see each other, and nothing looks in between.',
  },
  {
    kind: 'statements swapped',
    before: /^\w+\.value = (true|false|null|'[^']*');$/,
    after: /^(window\.)?clear(Timeout|Interval)\(\w+\);$/,
    why: 'Stopping a timer and storing a constant do not see each other, and nothing looks in between.',
  },
  {
    kind: 'statements swapped',
    before: /^(if \(\w+\) )?(window\.)?clear(Timeout|Interval)\(\w+\);$/,
    after: /^\w+\.value = (true|false|null|'[^']*');$/,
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
    ids: ['particle-field'],
    kind: 'statements swapped',
    before: /^\w+ = \w+\.\w+;$/,
    after: /^\w+ = \w+\.\w+;$/,
    why: 'Two variables that take one member each of the same measurement do not see each other.',
  },
  {
    kind: 'key changed',
    before: /^:key="'[^']*'"$/,
    after: /^$/,
    why: 'A constant is the same key every time, and one branch of a `v-if` has a key of its own from the template compiler.',
  },
  {
    ids: ['rating'],
    kind: 'key changed',
    before: /^row$/,
    after: /^\(row, place\)$/,
    why: 'The key is the number of the star, which is its place with one added. The place alone tells the same stars apart.',
  },
  {
    ids: ['alert'],
    on: /typeof node\.children === 'string' \? node\.children : ''/,
    why: 'The one place that calls this helper stands behind `typeof $slots.default === "number"`, and what a parent wrote is a function in Vue.',
  },
  {
    ids: ['search-field'],
    kind: 'dependency left out',
    before: /^\(\) => shortcut$/,
    why: 'The listener reads the newest `shortcut` when a key is pressed, so it need not be added again for another one.',
  },
  {
    ids: ['toast', 'search-field'],
    kind: 'option left out',
    before: /^flush: 'post',$/,
    after: /^$/,
    why: 'This effect only starts a timer, and reads nothing of the page: before or after the page is written is the same moment to it.',
  },
  {
    ids: ['radio-group', 'data-table'],
    kind: 'another event',
    before: /^@change$/,
    after: /^@input$/,
    why: 'A browser fires both on a radio and on a checkbox, one right after the other, for the same clicks.',
  },
];
