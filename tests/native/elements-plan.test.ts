import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import * as t from '@babel/types';
import { makeProject } from '../../src/analyzer/deps.js';
import { generate, parseSource } from '../../src/analyzer/parse.js';
import { TypeOracle } from '../../src/ir/oracle.js';
import { buildGraph, lowerGraph } from '../../src/pipeline.js';
import { elementsPass } from '../../src/targets/native/elements/index.js';
import { emitNative } from '../../src/targets/native/emit.js';
import type { ElementPlan, NativeContext, NativePass } from '../../src/targets/native/plan.js';
import { tempProject } from '../helpers.js';
import { converted } from './converted.js';

/** Converts one file with the elements pass and what another pass asks of its plans, by the class each element has. */
async function planned(source: string, ask: (plan: (name: string) => ElementPlan, ctx: NativeContext) => void): Promise<{ code: string; plan: (name: string) => ElementPlan }> {
  const dir = tempProject({ 'a.tsx': source });
  const plans = new Map<string, ElementPlan>();
  const plan = (name: string): ElementPlan => {
    const found = plans.get(name);
    assert.ok(found, `no element with the class ${name}`);
    return found;
  };
  const other: NativePass = {
    name: 'test',
    analyse(ctx) {
      t.traverseFast(ctx.ast, (node) => {
        if (!t.isJSXElement(node)) return;
        const name = node.openingElement.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && a.name.name === 'className')?.value;
        if (t.isStringLiteral(name)) plans.set(name.value, ctx.plan(node));
      });
      ask(plan, ctx);
    },
  };
  try {
    const entry = resolve(dir.file('a.tsx'));
    const project = makeProject(entry, {});
    const { nodes } = buildGraph(entry, project);
    const modules = lowerGraph(nodes, project, 'react-native');
    const { files } = await emitNative({ nodes, modules, project, oracle: new TypeOracle(project, nodes.map((n) => n.file)), diagnostics: [], passes: [elementsPass, other] });
    return { code: files.find((f) => f.path === 'a.tsx')?.contents ?? '', plan };
  } finally {
    dir.remove();
  }
}

/** The outermost element of the output, without its line breaks and indents. */
function markup(code: string): string {
  let found: t.JSXElement | null = null;
  t.traverseFast(parseSource(code, 'a.tsx').program, (node) => {
    if (!found && t.isJSXElement(node)) found = node;
  });
  assert.ok(found, code);
  return generate(found, { jsescOption: { quotes: 'double' } }).code.replace(/='([^']*)'/g, '="$1"').replace(/\n\s*/g, '');
}
const view = (name: string): t.JSXElement => t.jsxElement(t.jsxOpeningElement(t.jsxIdentifier(name), [], true), null, []);

test('a layer goes under or over the content of a box; what holds only words gets a box around it', async () => {
  const layers = (plan: ElementPlan): void => void plan.layers.push({ by: 'test', place: 'under', element: view('Skin') }, { by: 'test', place: 'over', element: view('Shine') });
  const box = await planned(`export function A() {\n  return <div className="box"><svg /></div>;\n}\n`, (plan) => layers(plan('box')));
  assert.equal(markup(box.code), '<View className="box"><Skin /><Svg /><Shine /></View>');
  const words = await planned(`export function A() {\n  return <p className="words">Hello</p>;\n}\n`, (plan) => layers(plan('words')));
  assert.equal(markup(words.code), '<View><Skin /><Text className="words">Hello</Text><Shine /></View>');
});

test('wraps stand around an element, the first outermost, and the key goes with them', async () => {
  const { code } = await planned(`export function A({ all }: { all: string[] }) {\n  return all.map((a) => <div className="row" key={a}><svg /></div>);\n}\n`, (plan) => {
    plan('row').wraps.push(
      { by: 'test', name: 'MaskedView', from: '@react-native-masked-view/masked-view', props: new Map() },
      { by: 'test', name: 'View', from: 'react-native', props: new Map([['collapsable', t.booleanLiteral(false)]]) },
    );
  });
  assert.equal(markup(code), '<MaskedView key={a}><View collapsable={false}><View className="row"><Svg /></View></View></MaskedView>');
});

test('an attribute another pass replaces or removes is the one that is written', async () => {
  const { code } = await planned(`export function A() {\n  return <div className="box" id="a" title="b" />;\n}\n`, (plan) => {
    plan('box').attrs.set('id', t.stringLiteral('c')).set('aria-label', null);
  });
  assert.equal(markup(code), '<View className="box" id="c" />');
});

test('the plan says how children stand, for the pass that lays them out', async () => {
  const { plan } = await planned(
    `export function A() {
  return (
    <div className="page">
      <div className="flex">
        <svg /> <svg />
      </div>
      <div className="line">
        <button onClick={() => {}}>One</button> <button onClick={() => {}}>Two</button>
      </div>
      <div className="mixed">
        Some <b>words</b>
        <div />
      </div>
      <p className="words" hidden>Hello <svg className="inline" /></p>
    </div>
  );
}
`,
    () => {},
  );
  assert.equal(plan('page').children, 'blocks');
  assert.equal(plan('flex').children, 'items');
  // two buttons with a space between them stand beside each other on the web
  assert.deepEqual([plan('line').children, plan('line').spaced], ['line', true]);
  // the Text made for the words of a box has the box's text style to take
  assert.deepEqual(plan('mixed').runs.map((r) => r.kind), ['text']);
  assert.deepEqual([plan('words').isText, plan('words').hidden], [true, true]);
  assert.equal(plan('inline').inSentence, true);
});

test('the animation of a motion element is the motion pass\'s: it stands on that pass\'s component, once, and the elements pass reports none', async () => {
  const source = `import { motion } from 'framer-motion';
export function Plain() { return <motion.div animate={{ x: 4 }} whileTap={{ scale: 0.9 }} id="a" contextMenu="b" />; }
export function Web(props: object) { return <motion.button whileHover={{ scale: 1.1 }} transition={{ duration: 1 }} {...props} />; }
export function Spread(props: object) { return <motion.p layout {...props}>Words</motion.p>; }
`;
  const c = await converted(source);
  c.is('Plain', '<MotionView id="a" animate={{ x: 4 }} whileTap={{ scale: 0.9 }}/>');
  c.is('Web', '<MotionButton transition={{ duration: 1 }} {...props}/>');
  c.is('Spread', '<GlidingText layout {...textProps(props)}>Words</GlidingText>');
  assert.doesNotMatch(c.code, /whileHover/);
  // an attribute with nothing to do on a phone is still said to be lost
  assert.deepEqual(c.said('native-attribute'), ['info 2']);
});
