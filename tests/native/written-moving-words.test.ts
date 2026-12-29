import assert from 'node:assert/strict';
import test from 'node:test';
import { needsKit } from '../native.js';
import { moving } from './moving.js';

const SPACE = '\u00a0';

test('words that come one by one with Motion keep the space between them', needsKit, async () => {
  const screen = await moving(`
import { motion } from 'framer-motion';
export function Title({ words }: { words: string[] }) {
  return <h2 data-testid="title">{words.map((word, i) => <motion.span key={word} data-testid={word} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.1, delay: i * 0.1 }}>{word} </motion.span>)}</h2>;
}
export function Row() { return <div className="flex gap-2"><motion.span animate={{ opacity: 1 }}>item </motion.span></div>; }
export function Block() { return <p><motion.span className="inline-block" animate={{ opacity: 1 }}>block </motion.span><motion.span animate={{ opacity: 1 }}>line </motion.span></p>; }`, { component: 'Title', props: { words: ['Hello', 'world'] } });
  assert.deepEqual(screen.diagnostics, [], screen.code);
  assert.deepEqual(['Hello', 'world'].map((id) => screen.get({ testID: id }).text), [`Hello${SPACE}`, `world${SPACE}`]);
  assert.equal(screen.at('world', 'opacity'), 0);
  await screen.advance(400);
  assert.deepEqual([screen.at('Hello', 'opacity'), screen.at('world', 'opacity')], [1, 1]);
  // an item of a flex box, and an inline block, have no space at their ends on the web either
  assert.match(screen.code, />\s*item\s*</);
  assert.match(screen.code, />\s*block\s*</);
  assert.match(screen.code, /line(?:\\xA0|\u00a0)/);
});

test('words that come one by one with keyframes move, each in its place in the line', needsKit, async () => {
  const css = { 'said.css': '.said > span { animation: word 200ms linear calc(var(--at) * 100ms) backwards; } @keyframes word { from { opacity: 0; } }' };
  const screen = await moving(`
import type { CSSProperties } from 'react';
import './said.css';
export function Said({ text }: { text: string }) {
  return <p className="said" data-testid="said">{text.split(/(\\s+)/).map((word, k) => /^\\s+$/.test(word) ? word : <span key={k} data-testid={word} style={{ '--at': k / 2 } as CSSProperties}>{word}</span>)}</p>;
}`, { props: { text: 'All is well' } }, css);
  assert.deepEqual(screen.diagnostics, [], screen.code);
  assert.match(screen.get({ testID: 'said' }).text, /All\s+is\s+well/);
  await screen.advance(100);
  const [first, last] = ['All', 'well'].map((id) => Number(screen.at(id, 'opacity')));
  assert.ok(first! > 0.3 && last === 0, `${first} ${last}`);
  await screen.advance(500);
  assert.deepEqual(['All', 'is', 'well'].map((id) => screen.at(id, 'opacity') ?? 1), [1, 1, 1]);
});

test('a long part of a sentence stays in it, where a box would break the line elsewhere', needsKit, async () => {
  const screen = await moving(`export function Note() { return <p>Read <span className="animate-pulse">all of this first</span> please</p>; }`);
  assert.deepEqual(screen.diagnostics.map((d) => d.code), ['native-still']);
  assert.match(screen.code, /<Text[^>]*>\s*Read/);
});
