import * as t from '@babel/types';
import { asLatest, asMarkup, asWrite, propLocal } from '../../src/form/names.js';
import { copy } from '../../src/form/rename.js';
import { codeText } from '../../src/form/text.js';
import type { FormAttr, FormComponent, FormEvent, FormHook, FormNode, FormStep, FormUnit } from '../../src/form/types.js';
import { walkCode } from '../../src/form/walk.js';

/**
 * A form as a React module that runs, so a test can put the component that was read next to the one that was written and
 * see whether they behave the same. It is a checker and not a printer: the code is `createElement` calls nobody would want
 * to read, and it says the plainest thing React offers for each part of the form.
 *
 * It knows the form only from types.ts, so it shares no assumption with the reader.
 */
export function rebuild(unit: FormUnit): string {
  const used = new Set<string>();
  const placed: { line: number; text: string }[] = [
    ...unit.module.map((s) => ({ line: s.loc?.start.line ?? 0, text: code(s) })),
    ...unit.contexts.map((c) => ({ line: c.at.line, text: `${c.exported ? 'export ' : ''}const ${c.name} = $R.createContext(${c.fallback ? code(c.fallback) : 'undefined'});` })),
  ];
  const parts = [
    ...unit.imports.filter((i) => !i.typeOnly).map(importLine),
    ...unit.hooks.map(hook),
    ...unit.components.map(component),
    ...placed.sort((a, b) => a.line - b.line).map((p) => p.text),
  ];
  const body = parts.join('\n');
  for (const name of ['Motion', 'Portal']) if (body.includes(`$${name}`)) used.add(name);
  return [
    `import * as $R from 'react';`,
    ...(used.has('Portal') ? [`import { createPortal as $Portal } from 'react-dom';`] : []),
    ...(used.has('Motion') ? [`import { motion as $Motion, AnimatePresence as $MotionPresence } from 'framer-motion';`] : []),
    `const $h = $R.createElement, $F = $R.Fragment;`,
    `const $value = (v) => () => v;`,
    `const $rows = (list, row) => (list == null ? null : Array.from(list, row));`,
    `const $made = new Map();`,
    // what the component being rendered provides, whether it says so itself or a hook it calls does
    `const $provides = (globalThis.$provides ??= []);`,
    `const $inside = (view) => $provides.splice(0).reduceRight((within, [C, value]) => $h(C.Provider, { value }, within), view);`,
    ...(used.has('Motion') ? [`const $MotionOf = (C) => $made.get(C) ?? ($made.set(C, $Motion.create(C)), $made.get(C));`] : []),
    body,
  ].join('\n');
}

function importLine(i: FormUnit['imports'][number]): string {
  const from = JSON.stringify(i.from);
  if (i.imported === '') return `import ${from};`;
  if (i.imported === 'default') return `import ${i.local} from ${from};`;
  if (i.imported === '*') return `import * as ${i.local} from ${from};`;
  return `import { ${i.imported} as ${i.local} } from ${from};`;
}

/** Code of the form as code of React: writes are setter calls, a write that reads the latest value is an updater. */
function code(node: t.Node): string {
  const markups: string[] = [];
  const made = walkCode(copy(node), {
    enter(n, place) {
      const nodes = asMarkup(n);
      if (!nodes) return;
      place.replace(t.identifier(`$held_${markups.length}_`));
      markups.push(nodesText(nodes));
    },
    leave(n, place) {
      const write = asWrite(n);
      if (!write) return;
      const previous = `$previous_${write.cell}`;
      let reads = false;
      const value = walkCode(write.value, {
        enter(x, at) {
          if (asLatest(x) !== write.cell) return;
          reads = true;
          at.replace(t.identifier(previous));
        },
      });
      const next = reads ? t.arrowFunctionExpression([t.identifier(previous)], value) : t.callExpression(t.identifier('$value'), [value]);
      place.replace(t.callExpression(t.identifier(`$set_${write.cell}`), [next]));
    },
  });
  // an object right after an arrow or at the start of a statement needs its parentheses, which the generator adds itself
  return codeText(made).replace(/\$held_(\d+)_/g, (_, i: string) => markups[Number(i)] ?? '');
}

const list = (deps: t.Expression[] | string | undefined): string => (Array.isArray(deps) ? `, [${deps.map(code).join(', ')}]` : deps === 'mount' ? ', []' : '');

function step(s: FormStep, forwards: string | null): string {
  const given = 'given' in s && s.given ? code(s.given) : null;
  switch (s.kind) {
    case 'cell':
      return `const [${s.name}, $set_${s.name}] = $R.useState(${s.init ? (s.lazy ? `() => (${code(s.init)})` : `$value(${code(s.init)})`) : ''});`;
    case 'reducer':
      return `const [${s.name}, ${s.dispatch}] = $R.useReducer(${code(s.reduce)}, ${code(s.init)});`;
    case 'derived': {
      const value = given ? `(${given}) ? (${code(s.value)}) : undefined` : `(${code(s.value)})`;
      return `const ${s.name} = ${s.memo ? `$R.useMemo(() => ${value}${list(s.deps)})` : value};`;
    }
    case 'taken':
      return given
        ? `const [${s.names.join(', ')}] = (${given}) ? (() => { const ${code(s.pattern)} = ${code(s.value)}; return [${s.names.join(', ')}]; })() : [];`
        : `const ${code(s.pattern)} = ${code(s.value)};`;
    case 'element':
      return `const ${s.name} = $R.useRef(null);${forwards === s.name ? ` $R.useImperativeHandle($ref, () => ${s.name}.current);` : ''}`;
    case 'box':
      return `const ${s.name} = $R.useRef(${s.init ? code(s.init) : ''});`;
    case 'function':
      return `const ${s.name} = ${s.deps ? `$R.useCallback(${code(s.node)}${list(s.deps)})` : code(s.node)};`;
    case 'effect': {
      const body = code(s.body);
      if (s.when === 'render') return given ? `if (${given}) ${body}` : body;
      return `$R.${s.when === 'after-paint' ? 'useEffect' : 'useLayoutEffect'}(() => ${body}${list(s.deps)});`;
    }
    case 'id':
      return `const ${s.name} = $R.useId();`;
    case 'context':
      return `const ${s.name} = $R.useContext(${s.context});`;
    case 'provide':
      // read where the provider was: a value that needs a condition is only worked out when it holds
      return `$provides.push([${s.context}, ${given ? `(${given}) ? (${code(s.value)}) : undefined` : code(s.value)}]);`;
    case 'hook':
      return `${s.pattern ? `const ${code(s.pattern)} = ` : ''}${code(s.call)};`;
    case 'expose':
      return `$R.useImperativeHandle($ref, () => (${code(s.members)})${list(s.deps)});`;
    case 'run':
      return s.statements.map(code).join('\n');
  }
}

function component(c: FormComponent): string {
  const props = c.props.map((p) => `${JSON.stringify(p.name)}: ${propLocal(p.name)}${p.fallback ? ` = ${code(p.fallback)}` : ''}`);
  if (c.rest) props.push(`...${c.rest}`);
  const text = `function ${c.name}($props${c.forwards ? ', $ref' : ''}) {\nconst { ${props.join(', ')} } = $props;\n$provides.length = 0;\n${c.steps.map((s) => step(s, c.forwards)).join('\n')}\nreturn $inside(${nodesText([c.view])});\n}`;
  const whole = c.forwards ? `const ${c.name} = $R.forwardRef(${text});` : text;
  return [whole, ...exportsOf(c)].join('\n');
}

function exportsOf(thing: { name: string; exported: boolean; exportedAs?: string; isDefault?: boolean }): string[] {
  const out: string[] = [];
  if (thing.isDefault) out.push(`export default ${thing.name};`);
  if (thing.exported) out.push(`export { ${thing.name}${thing.exportedAs ? ` as ${thing.exportedAs}` : ''} };`);
  return out;
}

function hook(h: FormHook): string {
  return [`function ${h.name}(${h.params.map(code).join(', ')}) {\n${h.steps.map((s) => step(s, null)).join('\n')}\n${h.returns ? `return ${code(h.returns)};` : ''}\n}`, ...exportsOf(h)].join('\n');
}

/** Nodes as one expression, with a key when they are a row or stand in a keyed node. */
function nodesText(nodes: FormNode[], rowKey: string | null = null): string {
  if (nodes.length === 1) return nodeText(nodes[0]!, rowKey);
  if (nodes.length === 0 && rowKey === null) return 'null';
  return `$h(${['$F', rowKey === null ? 'null' : `{ key: ${rowKey} }`, ...nodes.map((n) => nodeText(n, null))].join(', ')})`;
}

const key = (name: string): string => (t.isValidIdentifier(name) ? name : JSON.stringify(name));

function given(entries: string[]): string {
  return entries.length ? `{ ${entries.join(', ')} }` : 'null';
}

/** Attributes, events and animation props in the order they are written: a later one wins, and a spread is one of them. */
function inOrder(attrs: FormAttr[], others: { after?: number; text: string }[], write: (a: FormAttr) => string): string[] {
  const all = attrs.map((a, i) => ({ place: i, text: a.name === '...' ? `...(${a.value === true ? 'true' : code(a.value)})` : write(a) }));
  for (const o of others) all.push({ place: o.after === undefined ? attrs.length : o.after - 0.5, text: o.text });
  return all.sort((a, b) => a.place - b.place).map((x) => x.text);
}

const attrValue = (a: FormAttr): string => (a.value === true ? 'true' : code(a.value));

/** The React names of HTML attributes that React does not take in their own spelling. */
const REACT_NAMES: Record<string, string> = { class: 'className', for: 'htmlFor', 'accept-charset': 'acceptCharset', 'http-equiv': 'httpEquiv' };
for (const name of ('tabIndex readOnly maxLength minLength autoComplete autoFocus autoPlay autoCapitalize autoCorrect colSpan rowSpan cellPadding cellSpacing contentEditable spellCheck encType noValidate ' +
  'formAction formNoValidate srcSet srcDoc srcLang crossOrigin playsInline allowFullScreen inputMode enterKeyHint dateTime hrefLang referrerPolicy fetchPriority accessKey useMap frameBorder controlsList ' +
  'disablePictureInPicture imageSizes imageSrcSet noModule radioGroup inert').split(' ')) REACT_NAMES[name.toLowerCase()] = name;

/** React's name for a DOM event. React's names are camel case by word, which the DOM's do not show. */
const EVENT_NAMES = new Map(
  ('onClick onDoubleClick onMouseDown onMouseUp onMouseMove onMouseEnter onMouseLeave onMouseOver onMouseOut onContextMenu onAuxClick onKeyDown onKeyUp onKeyPress onBeforeInput onInput onChange onSubmit onReset onInvalid ' +
    'onPointerDown onPointerUp onPointerMove onPointerEnter onPointerLeave onPointerOver onPointerOut onPointerCancel onGotPointerCapture onLostPointerCapture onTouchStart onTouchEnd onTouchMove onTouchCancel ' +
    'onDragStart onDrag onDragEnd onDragEnter onDragLeave onDragOver onDrop onDragExit onScroll onScrollEnd onWheel onCopy onCut onPaste onCompositionStart onCompositionEnd onCompositionUpdate onSelect onLoad onError ' +
    'onToggle onBeforeToggle onPlay onPause onEnded onTimeUpdate onVolumeChange onLoadedMetadata onLoadedData onLoadStart onDurationChange onProgress onWaiting onPlaying onSeeking onSeeked onCanPlay onCanPlayThrough onRateChange onStalled onSuspend onAbort onEmptied onEncrypted onResize onClose onCancel ' +
    'onAnimationStart onAnimationEnd onAnimationIteration onAnimationCancel onTransitionEnd onTransitionStart onTransitionRun onTransitionCancel').split(' ').map((n) => [n.slice(2).toLowerCase(), n]),
);
EVENT_NAMES.set('dblclick', 'onDoubleClick').set('focusin', 'onFocus').set('focusout', 'onBlur');

function eventProp(e: FormEvent, tag: string): string {
  // on a field React's onChange is the DOM's input; elsewhere only onInput hears it
  const name = e.name === 'input' && !e.capture && /^(input|textarea|select)$/.test(tag) ? 'onChange' : EVENT_NAMES.get(e.name);
  if (!name) throw new Error(`no React event for ${e.name}`);
  if (e.first.length) throw new Error('React has no modifiers');
  return `${name}${e.capture ? 'Capture' : ''}: ${code(e.handler)}`;
}

function nodeText(node: FormNode, rowKey: string | null): string {
  const keyed = rowKey === null ? [] : [`key: ${rowKey}`];
  switch (node.kind) {
    case 'element': {
      const others = [
        ...node.events.map((e) => ({ ...(e.after === undefined ? {} : { after: e.after }), text: eventProp(e, node.tag) })),
        ...(node.motion?.props ?? []).map((p) => ({ ...(p.after === undefined ? {} : { after: p.after }), text: `${key(p.name)}: ${code(p.value)}` })),
      ];
      const props = inOrder(node.attrs, others, (a) => `${key(Object.hasOwn(REACT_NAMES, a.name) ? REACT_NAMES[a.name]! : a.name)}: ${attrValue(a)}`);
      if (node.ref) props.push(`ref: ${code(node.ref)}`);
      const html = node.children.length === 1 && node.children[0]!.kind === 'html' ? node.children[0] : null;
      if (html) props.push(`dangerouslySetInnerHTML: { __html: ${code(html.value)} }`);
      const tag = node.motion ? `$Motion[${JSON.stringify(node.tag)}]` : JSON.stringify(node.tag);
      return `$h(${[tag, given([...keyed, ...props]), ...(html ? [] : node.children.map((n) => nodeText(n, null)))].join(', ')})`;
    }
    case 'component': {
      const others = [
        ...node.events.map((e) => ({ ...(e.after === undefined ? {} : { after: e.after }), text: `${key(e.name)}: ${code(e.handler)}` })),
        ...(node.motion?.props ?? []).map((p) => ({ ...(p.after === undefined ? {} : { after: p.after }), text: `${key(p.name)}: ${code(p.value)}` })),
      ];
      const props = inOrder(node.props, others, (a) => `${key(a.name)}: ${attrValue(a)}`);
      if (node.ref) props.push(`ref: ${code(node.ref)}`);
      let children: string[] = [];
      for (const s of node.slots) {
        if (s.args.length || s.called) props.push(`${key(s.name)}: (${s.args.join(', ')}) => ${nodesText(s.children)}`);
        else if (s.name === 'children') children = s.children.map((n) => nodeText(n, null));
        else props.push(`${key(s.name)}: ${nodesText(s.children)}`);
      }
      const is = node.picks ? code(node.picks) : /^(Suspense|SuspenseList|Activity|ViewTransition)$/.test(node.name) ? `$R.${node.name}` : node.name;
      return `$h(${[node.motion ? `$MotionOf(${is})` : is, given([...keyed, ...props]), ...children].join(', ')})`;
    }
    case 'text':
      return withKey(JSON.stringify(node.value), keyed);
    case 'value':
      return withKey(`(${code(node.expr)})`, keyed);
    case 'when': {
      const last = node.branches[node.branches.length - 1];
      let text = last?.test === null ? nodesText(last.children) : 'null';
      for (const b of [...node.branches].reverse()) if (b.test) text = `(${code(b.test)}) ? ${nodesText(b.children)} : ${text}`;
      return withKey(`(${text})`, keyed);
    }
    case 'each': {
      const params = [node.item ? code(node.item) : '$item', ...(node.index ? [node.index] : [])].join(', ');
      // several nodes without a key for the row are children of the list itself, each with its own key: a fragment would hide those
      const row = node.children.length > 1 && !node.key ? `[${node.children.map((n) => nodeText(n, null)).join(', ')}]` : nodesText(node.children, node.key && code(node.key));
      return withKey(`$rows(${code(node.list)}, (${params}) => { ${node.locals.map(code).join(' ')} return ${row}; })`, keyed);
    }
    case 'slot': {
      const { name } = node;
      const shown = node.args.length || node.called ? `${name}?.(${node.args.map(code).join(', ')})` : name;
      return withKey(node.fallback.length ? `(${shown} ?? ${nodesText(node.fallback)})` : shown, keyed);
    }
    case 'group':
      return node.locals?.length ? `(() => { ${node.locals.map(code).join(' ')} return ${nodesText(node.children, rowKey)}; })()` : nodesText(node.children, rowKey);
    case 'keyed':
      return withKey(nodesText(node.children, code(node.key)), keyed);
    case 'presence':
      return `$h(${['$MotionPresence', given([...keyed, ...node.attrs.map((a) => (a.name === '...' ? `...${attrValue(a)}` : `${key(a.name)}: ${attrValue(a)}`))]), ...node.children.map((n) => nodeText(n, null))].join(', ')})`;
    case 'portal':
      return `$Portal(${[nodesText(node.children), node.to ? code(node.to) : 'document.body', ...(rowKey === null ? [] : [rowKey])].join(', ')})`;
    case 'html':
      throw new Error('inner HTML stands beside other children');
  }
}

/** Something that has no props of its own gets its key from a fragment around it. */
function withKey(text: string, keyed: string[]): string {
  return keyed.length ? `$h($F, ${given(keyed)}, ${text})` : text;
}
