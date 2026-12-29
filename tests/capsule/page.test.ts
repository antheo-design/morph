import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { openPage, packPage, readCapsule, type CapsuleElement } from '../../src/capsule/index.js';

const KIT = process.env.MORPH_DOM_KIT ?? '';
const skip = KIT && existsSync(join(KIT, 'node_modules', 'happy-dom')) ? false : 'happy-dom is not here: set MORPH_DOM_KIT to a folder that has it installed';

describe('capsule: what the page holds', { skip }, () => {
  let window: { document: Document; close: () => void };
  before(async () => {
    const { Window } = (await import(createRequire(join(KIT, 'package.json')).resolve('happy-dom').replace(/^([A-Za-z]):/, 'file:///$1:').replace(/\\/g, '/'))) as { Window: new () => typeof window };
    window = new Window();
  });
  after(() => window.close());

  const show = (html: string): Element => {
    const root = window.document.createElement('div');
    root.innerHTML = html;
    window.document.body.replaceChildren(root);
    return root;
  };
  const one = <T extends Element>(root: Element, selector: string): T => {
    const found = root.querySelector(selector);
    assert.ok(found, selector);
    return found as T;
  };
  const FORM = `<form><input name="a"><input type="checkbox" checked><input type="password"><input type="radio" name="r"><input type="radio" name="r">
    <textarea>first</textarea><select multiple><option>1</option><option>2</option><option>3</option></select><details><summary>More</summary><p>x</p></details><div class="box"></div></form>`;

  it('what was typed, ticked, chosen, opened, scrolled and focused is there again', () => {
    const from = show(FORM);
    one<HTMLInputElement>(from, '[name=a]').value = 'half a wo';
    one<HTMLInputElement>(from, '[type=checkbox]').checked = false;
    from.querySelectorAll<HTMLInputElement>('[type=radio]')[1]!.checked = true;
    one<HTMLTextAreaElement>(from, 'textarea').value = 'first\nsecond';
    from.querySelectorAll('option')[2]!.selected = true;
    one<HTMLDetailsElement>(from, 'details').open = true;
    one(from, '.box').scrollTop = 40;
    one<HTMLInputElement>(from, '[name=a]').focus();
    one<HTMLInputElement>(from, '[name=a]').setSelectionRange(2, 5, 'backward');
    const { elements, left } = packPage([from]);
    assert.deepStrictEqual(left, []);

    // a framework's own elements stand around some of it: their tags are their own, so the count is the same
    const to = show(`<app-form>${FORM.replace('<textarea>', '<app-field><textarea>').replace('</textarea>', '</textarea></app-field>')}</app-form>`);
    assert.deepStrictEqual(openPage([to], elements), []);
    assert.equal(one<HTMLInputElement>(to, '[name=a]').value, 'half a wo');
    assert.equal(one<HTMLInputElement>(to, '[type=checkbox]').checked, false);
    assert.deepStrictEqual([...to.querySelectorAll<HTMLInputElement>('[type=radio]')].map((r) => r.checked), [false, true]);
    assert.equal(one<HTMLTextAreaElement>(to, 'textarea').value, 'first\nsecond');
    assert.deepStrictEqual([...to.querySelectorAll('option')].map((o) => o.selected), [false, false, true]);
    assert.ok(one<HTMLDetailsElement>(to, 'details').open);
    assert.equal(one(to, '.box').scrollTop, 40);
    const field = one<HTMLInputElement>(to, '[name=a]');
    assert.equal(window.document.activeElement, field);
    assert.deepStrictEqual([field.selectionStart, field.selectionEnd, field.selectionDirection], [2, 5, 'backward']);
  });

  it('a password, a chosen file, a drawing and a page in a frame stay, and are named', () => {
    const from = show('<input type="password"><canvas></canvas><iframe></iframe><p contenteditable>typed</p>');
    one<HTMLInputElement>(from, 'input').value = 'secret';
    const packed = packPage([from]);
    assert.deepStrictEqual(packed.left.map((l) => l.name), ['input 1', 'canvas 1', 'iframe 1', 'p 1']);
    assert.ok(!JSON.stringify(packed).includes('secret'));
  });

  it('an empty password field is not mentioned', () => {
    assert.deepStrictEqual(packPage([show('<input type="password">')]), { elements: [], left: [] });
  });

  it('text for a password or a file field that comes from outside is not put in', () => {
    const to = show('<input type="password"><input type="text">');
    openPage([to], [{ tag: 'input', nth: 0, text: 'x' }, { tag: 'input', nth: 1, text: 'y' }]);
    assert.deepStrictEqual([...to.querySelectorAll('input')].map((i) => i.value), ['', 'y']);
  });

  it('a field the code controls keeps what the code gave it', () => {
    const to = show('<input value="from state"><input>');
    openPage([to], [{ tag: 'input', nth: 0, text: 'old' }, { tag: 'input', nth: 1, text: 'typed' }], { controlled: (e) => e.getAttribute('value') !== null });
    assert.deepStrictEqual([...to.querySelectorAll('input')].map((i) => i.value), ['from state', 'typed']);
  });

  it('an element that is not there is named', () => {
    const left = openPage([show('<input>')], [{ tag: 'input', nth: 1, text: 'x' }]);
    assert.deepStrictEqual(left.map((l) => [l.name, l.why]), [['input 2', 'there is no such element here']]);
  });

  it('what a component shows elsewhere on the page is counted after its own', () => {
    const from = show('<input>');
    const elsewhere = window.document.createElement('div');
    elsewhere.innerHTML = '<input>';
    window.document.body.append(elsewhere);
    elsewhere.querySelector('input')!.value = 'in the dialog';
    const { elements } = packPage([from, elsewhere]);
    assert.deepStrictEqual(elements.filter((e) => e.text).map((e): Partial<CapsuleElement> => ({ nth: e.nth, text: e.text })), [{ nth: 1, text: 'in the dialog' }]);
  });

  it('writes only what the reader of capsules accepts', () => {
    const from = show(FORM);
    one<HTMLInputElement>(from, '[name=a]').focus();
    const { elements, left } = packPage([from]);
    const read = readCapsule({ format: 'antheo-capsule', version: 1, time: 1, root: 'F', instances: [], elements, things: [], left });
    assert.ok('capsule' in read, 'problem' in read ? read.problem : '');
  });
});
