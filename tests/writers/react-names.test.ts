import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import * as t from '@babel/types';
import { attributeName, domEvent } from '../../src/readers/react/attributes.js';
import { reactAttribute, reactEvent } from '../../src/writers/react/react-names.js';
import { PACKAGE } from '../readers/side-by-side.js';

/** React's own table: what it says it expects when an attribute is spelled in another way. */
function reactsOwn(): Map<string, string> {
  const code = readFileSync(join(PACKAGE, 'node_modules/react-dom/cjs/react-dom-client.development.js'), 'utf8');
  const [, body = ''] = /possibleStandardNames = \{([^}]*)\}/.exec(code) ?? [];
  return new Map([...body.matchAll(/"?([\w:-]+)"?:\s*"([^"]+)"/g)].map((m) => [m[1]!, m[2]!]));
}

test('every attribute React has a name for is written with that name', () => {
  const own = reactsOwn();
  assert.ok(own.size > 400, `only ${own.size} names were found in react-dom`);
  // props of React that are no attributes, and names HTML and SVG give another case each
  const skipped = new Set(['children', 'dangerouslysetinnerhtml', 'defaultchecked', 'defaultvalue', 'innerhtml', 'suppresscontenteditablewarning', 'suppresshydrationwarning', 'ref', 'key', 'style']);
  const wrong: string[] = [];
  for (const [name, react] of own) {
    if (skipped.has(name)) continue;
    // the table has `strokewidth` and `stroke-width` for one attribute: the form has the name the attribute really has
    const attribute = attributeName(react, 'div');
    if (attribute.replace(/[-:]/g, '') !== name.replace(/[-:]/g, '').toLowerCase()) continue;
    // an SVG attribute with capitals keeps them on an SVG element, the only place it means something
    const svg = react !== react.toLowerCase() && reactAttribute(attribute, 'div') === attribute;
    const written = svg ? reactAttribute(attributeName(react, 'svg'), 'svg') : reactAttribute(attribute, 'div');
    if (written !== react) wrong.push(`${name}: ${written} instead of ${react}`);
  }
  assert.deepEqual(wrong, []);
});

test('an attribute that is not React\'s keeps its spelling, and a custom element gets all of its own', () => {
  assert.equal(reactAttribute('data-row-id', 'li'), 'data-row-id');
  assert.equal(reactAttribute('aria-labelledby', 'li'), 'aria-labelledby');
  assert.equal(reactAttribute('viewBox', 'svg'), 'viewBox');
  assert.equal(reactAttribute('tabindex', 'svg'), 'tabIndex');
  assert.equal(reactAttribute('readonly', 'x-field'), 'readonly');
  assert.equal(reactAttribute('class', 'x-field'), 'className');
});

test('an event is heard by the prop that hears exactly it, or by none', () => {
  const heard: [string, string, string | null | undefined, string | null][] = [
    ['click', 'button', undefined, 'onClick'],
    ['dblclick', 'p', undefined, 'onDoubleClick'],
    ['focusin', 'div', undefined, 'onFocus'],
    ['gotpointercapture', 'div', undefined, 'onGotPointerCapture'],
    ['input', 'input', 'text', 'onChange'],
    ['input', 'textarea', undefined, 'onChange'],
    ['input', 'input', 'file', 'onInput'],
    ['input', 'div', undefined, 'onInput'],
    ['change', 'select', undefined, 'onChange'],
    ['change', 'input', 'checkbox', 'onChange'],
    // when a text field is left: React has nothing for it
    ['change', 'input', 'text', null],
    ['change', 'textarea', undefined, null],
    // a focus that does not come up from inside, and an event of the author's own
    ['focus', 'input', undefined, null],
    ['picked', 'x-picker', undefined, null],
  ];
  for (const [name, tag, type, prop] of heard) assert.equal(reactEvent(name, tag, type), prop, `${name} on ${tag} ${type}`);
  assert.equal(reactEvent('click', 'div', undefined, true), 'onClickCapture');
});

test('the reader hears in a prop what the writer wrote it for', () => {
  for (const [name, tag, type] of [['click', 'a', undefined], ['keydown', 'input', 'text'], ['input', 'input', 'text'], ['change', 'select', undefined], ['focusout', 'div', undefined], ['scrollend', 'div', undefined], ['transitionrun', 'div', undefined]] as const) {
    const prop = reactEvent(name, tag, type, true)!;
    const back = domEvent(prop, tag, type === undefined ? undefined : t.stringLiteral(type));
    assert.deepEqual([back.name, back.capture], [name, true], prop);
  }
});
