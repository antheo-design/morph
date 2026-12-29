import * as t from '@babel/types';
import { atOf } from '../../form/at.js';
import { uncommented } from '../../form/layout.js';
import type { FormComponent, FormContext, FormNode } from '../../form/types.js';
import { walkUnit } from '../../form/walk.js';
import { toReact } from './code.js';
import { componentText, hookText } from './component.js';
import { customTags } from './custom-tags.js';
import { importLines } from './imports.js';
import { animatedKey } from './jsx.js';
import { printed } from './print.js';
import { constant, memberOf } from './steps.js';
import { Writing, type FileWriting } from './writing.js';

interface Part {
  text: string;
  /** where it stood; what a React file had stays in its order */
  line: number;
  column: number;
  /** its last line there, where the text is a statement of the source: the next one may stand right under it */
  end?: number;
}

/** The whole file as text, before it is laid out: imports, then what the module declares. */
export function fileText(file: FileWriting): string {
  const { unit } = file;
  nameAnimated(file);
  const part = (text: string, at: { line: number; column: number }): Part => ({ text, line: at.line, column: at.column });
  const statement = (s: t.Statement, text: string): Part => {
    const at = atOf(s, unit.file);
    return { text, line: s.leadingComments?.[0]?.loc?.start.line ?? at.line, column: at.column, end: at.endLine };
  };
  const outer = moduleWriting(file);
  const types = unit.types.map((s) => statement(s, printed(uncommented(s))));
  const module = unit.module.map((s) => statement(s, printed(toReact(s, outer))));
  const contexts = unit.contexts.map((c) => part(contextText(c, outer), c.at));
  const hooks = unit.hooks.map((h) => part(hookText(h, file), h.at));
  const placed = new Set<string>();
  const components = unit.components.map((c) => {
    const text = componentText(c, file);
    const own = [...file.animated].filter(([, a]) => t.isIdentifier(a.of, { name: c.name }));
    own.forEach(([key]) => placed.add(key));
    return part([text, ...own.map(([, a]) => animatedText(a, file))].join('\n\n'), c.at);
  });
  const parts = [...types, ...module, ...contexts, ...hooks, ...components];
  if (unit.source === 'react') parts.sort((a, b) => a.line - b.line || a.column - b.column);
  const outside = [...file.animated].filter(([key]) => !placed.has(key)).map(([, a]) => animatedText(a, file));
  // read last: writing the parts is what finds out which names of React they need
  const imports = importLines(unit.imports, file.added);
  // a React file has said what its own tags are, wherever it did
  const tags = unit.source === 'react' ? '' : customTags(unit);
  const body = parts.map((p, i) => {
    const before = parts[i - 1];
    const close = before?.end !== undefined && p.end !== undefined && p.line - before.end === 1;
    return `${i === 0 ? '' : close ? '\n' : '\n\n'}${p.text}`;
  });
  return [imports.join('\n'), tags, ...outside, body.join(''), ...file.helpers.map(printed)].filter(Boolean).join('\n\n') + '\n';
}

/** Module code has no states or props, only markup and imports. */
function moduleWriting(file: FileWriting): Writing {
  const at = { file: file.unit.file, line: 1, column: 0, endLine: 1, endColumn: 0 };
  return new Writing(file, { name: '', exported: false, params: [], steps: [], names: new Map(), returns: null, at }, new Set(), []);
}

function contextText(c: FormContext, w: Writing): string {
  // elsewhere the type of a context is that of what a provider gives, and says nothing of there being none
  const live = w.file.unit.source !== 'react';
  const type = c.type ?? (live && !c.fallback ? t.tsAnyKeyword() : null);
  const call = t.callExpression(t.identifier(w.file.react('createContext')), [c.fallback ? toReact(c.fallback, w) : live ? t.tsNonNullExpression(t.identifier('undefined')) : t.identifier('undefined')]);
  if (type) call.typeParameters = t.tsTypeParameterInstantiation([type]);
  return `${c.exported ? 'export ' : ''}${printed(constant(t.identifier(c.name), call))}`;
}

/** `motion.create(Card)` makes a new component each time it runs, so it is a constant of the file, not of a render. */
function nameAnimated(file: FileWriting): void {
  const local = (c: FormComponent, e: t.Expression): boolean => {
    let root = e;
    while (t.isMemberExpression(root)) root = root.object as t.Expression;
    return !t.isIdentifier(root) || c.names.has(root.name);
  };
  const visit = (n: FormNode, c: FormComponent | null): void => {
    if (n.kind !== 'component' || !n.motion) return;
    const key = animatedKey(n);
    if (file.animated.has(key)) return;
    const of = n.picks ?? memberOf(n.name);
    if (n.picks && c && local(c, n.picks)) {
      file.refuse('react-animated-pick', 'The component that is animated here is chosen while the page runs. motion.create would make a new one on every render, and its state would be lost.', n.at);
      return;
    }
    const name = file.fresh(`Motion${(n.picks ? 'Tag' : n.name).split('.').pop()!}`);
    file.animated.set(key, { local: name, of });
  };
  for (const c of file.unit.components) walkUnit({ ...file.unit, imports: [], module: [], types: [], contexts: [], hooks: [], components: [c] }, { node: (n) => visit(n, c) });
  walkUnit({ ...file.unit, components: [] }, { node: (n) => visit(n, null) });
}

function animatedText(a: { local: string; of: t.Expression }, file: FileWriting): string {
  return printed(constant(t.identifier(a.local), t.callExpression(t.memberExpression(t.identifier(file.motion('motion')), t.identifier('create')), [a.of])));
}
