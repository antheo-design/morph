import { parse } from '@babel/parser';
import * as t from '@babel/types';
import { CALLS, neutral, type NeutralCall } from '../../form/calls.js';
import { atOf } from '../../form/at.js';
import { digest } from '../../form/live/digest.js';
import { inScope, unwrap } from '../../form/scope.js';
import type { FormAttr, FormComponent, FormEvent, FormUnit } from '../../form/types.js';
import { moduleScope, walkCode, walkComponent, walkUnit } from '../../form/walk.js';
import { SOURCES } from '../../writers/react/live/helpers.js';
import { attributeName, domEvent, isEventProp } from './attributes.js';

/** Functions Morph writes into a React file (writers/react/live/helpers.ts) that are exactly one of the form's own calls. */
const STANDS_FOR = {
  classes: { call: 'class', why: 'it joins class names as Vue, Svelte and clsx do' },
  styles: { call: 'style', why: 'it makes one style of several, where the later one wins' },
  toText: { call: 'text', why: 'it gives a value as the text Vue shows for it' },
  looseEqual: { call: 'looseEqual', why: 'it compares form values as Vue does' },
  toNumber: { call: 'looseNumber', why: 'it reads the number a text starts with' },
  itemsOf: { call: 'items', why: 'it gives what a Vue list goes through' },
  mergeProps: { call: 'merge', why: 'it joins class names, styles and handlers with those a caller gives, as Vue does on an element' },
} as const satisfies Partial<Record<keyof typeof SOURCES, { call: NeutralCall; why: string }>>;

type Own = keyof typeof STANDS_FOR;

let known: Map<string, Own> | null = null;

/** Each of them by its exact words, so a function somebody changed is read as the code it is. */
function byWords(): Map<string, Own> {
  return (known ??= new Map(
    (Object.keys(STANDS_FOR) as Own[]).map((name) => {
      const source = SOURCES[name];
      const fn = parse(source, { sourceType: 'module', plugins: ['typescript'] }).program.body.find((s) => t.isFunctionDeclaration(s))!;
      return [digest(source.slice(fn.start!, fn.end!)), name];
    }),
  ));
}

const functionOf = (s: t.Statement): t.FunctionDeclaration | null => (t.isFunctionDeclaration(s) && s.id ? s : null);

/** The functions of a file that are Morph's own, by the name each has there. `code` is the text of the file. */
export function ownFunctions(statements: readonly t.Statement[], code: string): Map<string, Own> {
  const out = new Map<string, Own>();
  for (const s of statements) {
    const name = functionOf(s)?.id?.name;
    // a file that has the name already gave the function another one: `classes2`
    const like = name && (Object.keys(STANDS_FOR) as Own[]).find((own) => name.startsWith(own));
    if (!name || !like || typeof s.start !== 'number' || typeof s.end !== 'number') continue;
    const words = code.slice(s.start, s.end);
    const own = byWords().get(digest(name === like ? words : words.replaceAll(new RegExp(`\\b${name}\\b`, 'g'), like)));
    if (own) out.set(name, own);
  }
  return out;
}

/** The form's own calls that stand for these functions. */
export const callsOf = (own: ReadonlyMap<string, Own>): Set<string> => new Set([...own.values()].map((what) => CALLS[STANDS_FOR[what].call]));

/**
 * Reads every call of one of them as the call of the form it stands for, and takes out the functions nothing calls after
 * that. One that other code of the file still needs stays as it is.
 */
export function readOwnFunctions(unit: FormUnit, own: ReadonlyMap<string, Own>): void {
  if (!own.size) return;
  const isOwn = (s: t.Statement): boolean => own.has(functionOf(s)?.id?.name ?? '');
  const theirs = unit.module.filter(isOwn);
  unit.module = unit.module.filter((s) => !isOwn(s));
  for (const c of unit.components) joined(c, own);
  // the module's own names do not count: it is one of them that is called
  const around = moduleScope(unit);
  walkUnit(unit, {
    enter(node, place) {
      if (!t.isCallExpression(node) || !t.isIdentifier(node.callee)) return;
      const what = own.get(node.callee.name);
      // one that is not spread on an element is no more than a function
      if (!what || what === 'mergeProps' || (inScope(place.scope, node.callee.name) && !inScope(around, node.callee.name)) || !node.arguments.every((a) => t.isExpression(a))) return;
      node.callee = t.identifier(CALLS[STANDS_FOR[what].call]);
    },
  });
  const used = new Set<string>();
  walkUnit(unit, { name: (n, place) => void (place.role !== 'declare' && used.add(n.name)) });
  const left = new Map(theirs.map((s) => [functionOf(s)!.id!.name, s]));
  for (const name of used) {
    const s = left.get(name);
    if (s) walkCode(s, { name: (n, place) => void (place.role !== 'declare' && used.add(n.name)) });
  }
  for (const [name, statement] of left) {
    if (used.has(name)) unit.module.push(statement);
    else (unit.trusted ??= []).push({ code: 'react-own-function', message: `${name} is written by Morph: ${STANDS_FOR[own.get(name)!].why}.`, at: atOf(statement, unit.file) });
  }
}

/**
 * `<input {...mergeProps({ className: 'field', onChange: put }, attrs)} />` is an input with that class and that handler and
 * the caller's joined with them (`$merge(attrs)`): what stands in an object before the caller's stands before them, what stands after, after.
 */
function joined(c: FormComponent, own: ReadonlyMap<string, Own>): void {
  walkComponent(c, {
    node(n) {
      if (n.kind !== 'element' && n.kind !== 'component') return;
      const attrs = n.kind === 'element' ? n.attrs : n.props;
      const tag = n.kind === 'element' ? n.tag : null;
      const type = attrs.find((a) => a.name === 'type')?.value;
      for (let at = 0; at < attrs.length; at++) {
        const a = attrs[at]!;
        const call = a.name === '...' && a.value !== true ? unwrap(a.value) : null;
        if (!t.isCallExpression(call) || !t.isIdentifier(call.callee) || own.get(call.callee.name) !== 'mergeProps') continue;
        const parts = call.arguments.map((x) => (t.isObjectExpression(x) ? namedIn(x) : t.isExpression(x) ? x : null));
        const caller = parts.filter((p) => p !== null && !Array.isArray(p));
        // one caller, and objects whose names can all be read
        if (parts.includes(null) || caller.length !== 1) continue;
        const put: FormAttr[] = [];
        const events: FormEvent[] = [];
        for (const p of parts) {
          if (!Array.isArray(p)) put.push({ name: '...', value: neutral('merge', p as t.Expression), at: a.at });
          else {
            for (const { name, value } of p) {
              if (!isEventProp(name)) put.push({ name: tag === null ? name : attributeName(name, tag), value, at: a.at });
              else if (tag === null) events.push({ name, handler: value, capture: false, passive: false, first: [], after: at + put.length, at: a.at });
              else events.push({ ...domEvent(name, tag, type), handler: value, first: [], after: at + put.length, at: a.at });
            }
          }
        }
        for (const e of n.events) if (e.after !== undefined && e.after > at) e.after += put.length - 1;
        attrs.splice(at, 1, ...put);
        n.events.push(...events);
        at += put.length - 1;
      }
    },
  });
}

/** The props an object names, or null when it has a spread, a method or a name that is worked out. */
function namedIn(o: t.ObjectExpression): { name: string; value: t.Expression }[] | null {
  const out: { name: string; value: t.Expression }[] = [];
  for (const p of o.properties) {
    if (!t.isObjectProperty(p) || p.computed || !t.isExpression(p.value)) return null;
    out.push({ name: t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : '', value: p.value });
  }
  return out.every((p) => p.name) ? out : null;
}
