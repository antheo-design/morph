import type { FormSource } from '../form/types.js';
import type { Facts } from './facts.js';
import type { Kit } from './kit.js';
import { ANY, type Declared, isText, KIND, NIL } from './kinds.js';
import { eachLeaf, kindsHere } from './leaves.js';
import { quote } from './say.js';
import type { Term } from './term.js';

const words = (s: string): Set<string> => new Set(s.split(' '));

/** Attributes HTML defines as on or off. React's list (its `BOOLEAN` properties) is the same for the ones it knows. */
export const ON_OFF = words(
  'allowfullscreen async autofocus autoplay checked controls default defer disabled disablepictureinpicture disableremoteplayback formnovalidate hidden inert ismap itemscope loop multiple muted nomodule novalidate open playsinline readonly required reversed selected',
);
/** Attributes that hold the words "true" and "false". */
const WORDS = words('contenteditable draggable spellcheck');
/** On or off, or a text of their own. */
const BOTH = words('download capture');

/** What a reading of an attribute or text needs to know. */
export interface Reading {
  kit: Kit;
  source: FormSource;
  facts: Facts;
  declared: Declared;
  /** says what is taken for granted about a value whose type is not in the file */
  assume(sentence: string): void;
}

/** The value a boolean attribute has when it is on. */
const on = (r: Reading): Term => r.kit.true;

/**
 * What an attribute with this value is on the page: `undefined` when it is not on the element, true for a boolean one
 * that is on, and a text otherwise. The rules are those of React DOM (`setProp`), of Vue's `patchProp`, of Svelte's
 * attributes and of Angular's `[attr.x]` and property bindings.
 */
export function attributeOf(name: string, value: Term | 'bare', r: Reading): Term {
  const { kit } = r;
  const react = r.source === 'react' || r.source === 'react-native';
  // `<b hidden>` is `hidden={true}` in JSX and the empty text in a template
  const x = value === 'bare' ? (react || ON_OFF.has(name) ? kit.true : kit.const('')) : value;
  if (ON_OFF.has(name)) return kit.by('boolean-attribute'), eachLeaf(kit, x, r.facts, (leaf, facts) => onOff(leaf, facts, react, r));
  if (name.startsWith('aria-') || name.startsWith('data-') || WORDS.has(name)) return eachLeaf(kit, x, r.facts, (leaf, facts) => inWords(leaf, facts, r));
  if (BOTH.has(name)) return eachLeaf(kit, x, r.facts, (leaf, facts) => (leaf.t === 'const' && typeof leaf.value === 'boolean' ? (leaf.value ? kit.const('') : absent(kit)) : inWords(leaf, facts, r)));
  if (!react) return eachLeaf(kit, x, r.facts, (leaf, facts) => inWords(leaf, facts, r));
  return eachLeaf(kit, x, r.facts, (leaf, facts) => {
    const kinds = kindsHere(kit, leaf, facts, r.declared);
    // React leaves out an attribute it does not know as boolean when it is given true or false
    if (!(kinds & ~(KIND.boolean | NIL))) return absent(kit);
    if (kinds === ANY) r.assume(`${quote(leaf)} is not true or false where it is given to \`${name}\`: React leaves the attribute out then, other frameworks write the word. No type in the file says so.`);
    else if (kinds & KIND.boolean) return kit.choice(isBooleanTest(kit, leaf), absent(kit), inWords(leaf, facts, r));
    return inWords(leaf, facts, r);
  });
}

const absent = (kit: Kit): Term => (kit.by('attribute-left-out'), kit.undefined);
const isBooleanTest = (kit: Kit, x: Term): Term => kit.equal(kit.op('typeof', [x]), kit.const('boolean'));

function onOff(x: Term, facts: Facts, react: boolean, r: Reading): Term {
  const { kit } = r;
  // `disabled=""` in a template is on; in JSX the empty text is falsy, and React leaves it out
  if (x.t === 'const') return x.value || (x.value === '' && !react) ? on(r) : kit.undefined;
  const kinds = kindsHere(kit, x, facts, r.declared);
  if (r.source === 'vue' && facts.truth(x) === null && kinds & KIND.string) {
    if (kinds !== ANY) return kit.choice(kit.or(kit.equal(x, kit.const('')), x), on(r), kit.undefined);
    r.assume(`${quote(x)} is not an empty text where it turns an attribute on or off: Vue counts that as on, React as off. No type in the file says so.`);
  }
  return kit.choice(x, on(r), kit.undefined);
}

const whereThere = (x: Term, facts: Facts, kit: Kit): Facts => facts.assume(kit.nil(x), false) ?? facts;

/** The text of true or false alone (`String(on)`, `${on}`) as the choice of two words it is; null for any other text. */
function wordOf(x: Term, facts: Facts, r: Reading): Term | null {
  const only = x.t === 'glue' && x.parts.length === 1 ? x.parts[0]! : null;
  if (!only || kindsHere(r.kit, only, facts, r.declared) & ~(KIND.boolean | NIL)) return null;
  // a missing value shows as the word undefined here, so it has to be known to be there
  if (kindsHere(r.kit, only, facts, r.declared) & NIL && facts.nil(only) !== false) return null;
  r.kit.by('words-for-true-and-false');
  return r.kit.choice(only, r.kit.const('true'), r.kit.const('false'));
}

/** A value as the text of an attribute: missing when it is null or undefined, and true and false as words. */
function inWords(x: Term, facts: Facts, r: Reading): Term {
  const { kit } = r;
  if (x.t === 'const') {
    if (x.value === null || x.value === undefined) return absent(kit);
    if (typeof x.value === 'number') kit.by('number-as-text');
    if (typeof x.value === 'boolean') kit.by('words-for-true-and-false');
    return kit.const(String(x.value));
  }
  if (isText(x)) return wordOf(x, facts, r) ?? x;
  const kinds = kindsHere(kit, x, facts, r.declared);
  const text = wordOf(kit.glue([x]), whereThere(x, facts, kit), r) ?? kit.glue([x]);
  return kinds & NIL && facts.nil(x) !== false ? kit.choice(kit.nil(x), absent(kit), text) : text;
}

/**
 * `typeof x === 'boolean' ? '' : x` in a template shows what React shows for `x`. Where no type says that x may be a
 * boolean, React's text is read as if it were none (and says so); asking first is then no difference.
 */
export function askedOfBooleans(shown: Term, r: Reading): Term {
  const { kit } = r;
  if (shown.t !== 'choice' || r.source === 'react' || r.source === 'react-native') return shown;
  const { test } = shown;
  if (shown.yes === kit.const('') && test.t === 'op') {
    const asked = test.args.map((a) => (a.t === 'op' && a.op === 'typeof' ? a.args[0] : null)).find((a) => a);
    if (asked && test === isBooleanTest(kit, asked) && kindsHere(kit, asked, r.facts, r.declared) === ANY) return kit.by('nothing-shows-nothing'), askedOfBooleans(shown.no, r);
  }
  return kit.choice(test, askedOfBooleans(shown.yes, r), askedOfBooleans(shown.no, r));
}

/** Whether all a list written out in the code holds are texts and numbers, as far as it can be told. */
const holdsNoBoolean = (kit: Kit, x: Term, r: Reading): boolean => x.t !== 'list' || x.items.every((one) => !(kindsHere(kit, one, r.facts, r.declared) & (KIND.boolean | KIND.object | KIND.function)) );

/**
 * What a value shows as text. React shows nothing for true and false, the others show the word; all show nothing for
 * null and undefined.
 */
export function shownText(value: Term, r: Reading): Term {
  const { kit } = r;
  const react = r.source === 'react' || r.source === 'react-native';
  const nothing = kit.const('');
  return eachLeaf(kit, value, r.facts, (x, facts) => {
    if (x.t === 'const') {
      if (x.value === null || x.value === undefined) return kit.by('nothing-shows-nothing'), nothing;
      if (typeof x.value === 'boolean' && react) return kit.by('nothing-shows-nothing'), nothing;
      return kit.const(String(x.value));
    }
    // the reader could not tell the kind, so the text is what Vue makes of the value
    if (x.t === 'call' && !x.self && x.fn.t === 'sym' && x.fn.name === '$text') return shownText(x.args[0]!, { ...r, facts });
    if (isText(x)) return wordOf(x, facts, r) ?? x;
    const kinds = kindsHere(kit, x, facts, r.declared);
    if (!(kinds & ~(KIND.boolean | NIL)) && react) return kit.by('nothing-shows-nothing'), nothing;
    const orNothing = (text: Term): Term => (kinds & NIL && facts.nil(x) !== false ? (kit.by('nothing-shows-nothing'), kit.choice(kit.nil(x), nothing, text)) : text);
    if (kinds === ANY) {
      kit.textual.add(x);
      r.assume(`${quote(x)} is a text or a number where it is shown. No type in the file says so, and React shows true, false and lists in its own way.`);
    }
    // React shows the members of a list one after another, which is what `list.join('')` is
    if (react && !(kinds & ~(KIND.object | NIL)) && holdsNoBoolean(kit, x, r)) {
      r.assume(`${quote(x)} is a list of texts and numbers where it is shown.`);
      return orNothing(kit.call(kit.const('join'), x, [kit.const('')]));
    }
    if (kinds !== ANY && kinds & (KIND.object | KIND.function)) return orNothing(kit.call(kit.sym('global', react ? '[React children]' : '[object as text]'), null, [x]));
    if (kinds !== ANY && kinds & KIND.boolean && react) return orNothing(kit.choice(isBooleanTest(kit, x), nothing, kit.glue([x])));
    return orNothing(wordOf(kit.glue([x]), whereThere(x, facts, kit), r) ?? kit.glue([x]));
  });
}
