import * as t from '@babel/types';
import { copy } from '../../../form/rename.js';
import type { At, FormComponent, FormHook, FormUnit, Unread } from '../../../form/types.js';
import { fallthrough, merges, restGoesTo } from './attributes.js';
import { calls } from './calls.js';
import { constants } from './constants.js';
import { effects, elements } from './effects.js';
import { eventTypes } from './event-types.js';
import { events } from './events.js';
import { fields } from './fields.js';
import { Helpers } from './helpers.js';
import { hookCalls } from './hook-calls.js';
import { hookNames } from './hook-names.js';
import { Hooks, type Imported } from './hooks.js';
import { imports, putScope, styles, types, type Beside } from './modules.js';
import { Names } from './names.js';
import { steadyFunctions } from './steady.js';
import { remedy, type Asked } from './remedy.js';
import { objects } from './objects.js';
import { provided } from './provided.js';
import { values } from './spelling.js';
import { startOnce } from './start.js';
import { oneName, tidy } from './tidy.js';
import { typing } from './typing.js';

export interface Snapshot {
  unit: FormUnit;
  /** differences that are left, each with its place: the file is written, and these are what to look at */
  notes: Unread[];
  /** what cannot be said in React */
  refused: Unread[];
  /** style sheets that go beside the file */
  beside: Beside[];
  /** functions the written code calls, which go below its components */
  helpers: t.Statement[];
}

/**
 * A form whose code reads the values of now (Vue, Svelte, Angular) as one whose code reads the values of its render, which
 * does the same. The rest of the writer knows only the second kind. Each step below takes one thing the other frameworks do
 * by themselves and puts it into words React has. `imported` finds the forms of the files this one takes hooks from.
 */
export async function snapshotOf(live: FormUnit, imported?: Imported): Promise<Snapshot> {
  const unit = copyOf(live);
  const notes: Unread[] = [];
  const refused: Unread[] = [];
  const add =
    (to: Unread[]) =>
    (code: string, message: string, at: At): void => {
      if (!to.some((x) => x.code === code && x.message === message && x.at.line === at.line && x.at.column === at.column)) to.push({ code, message, at });
    };
  const names = new Names(unit);
  const asked: Asked = { names, file: unit.file, source: unit.source, note: add(notes), refuse: add(refused) };
  const helpers = new Helpers(names);
  const hooks = new Hooks(live, imported);
  provided(unit, hooks, asked);
  for (const of of [...unit.hooks, ...unit.components]) {
    startOnce(of, hooks);
    tidy(of, unit.source);
    if ('view' in of) {
      objects(of, helpers);
      values(of);
      elements(of, asked);
      fallthrough(of, unit, asked);
      restGoesTo(of);
      fields(of, asked, helpers);
      events(of, asked, helpers);
    }
    hookCalls(of, hooks, asked);
    constants(of, unit, asked);
    effects(of, hooks, asked);
    remedy(of, asked);
    oneName(of);
    if ('view' in of) merges(of, helpers);
    calls(of, asked, helpers);
    if ('view' in of) steadyFunctions(of);
  }
  hookNames(unit, hooks, asked);
  eventTypes(unit);
  typing(unit);
  imports(unit, asked);
  types(unit);
  const helped = helpers.write(unit);
  const beside = await styles(unit, asked);
  unit.reads = 'snapshot';
  return { unit, notes, refused, beside, helpers: helped };
}

/** The form with what its framework does to the elements of a file with a scoped style sheet. */
export function withScope(unit: FormUnit): FormUnit {
  if (!unit.styles.some((s) => s.scoped)) return unit;
  const own = copyOf(unit);
  putScope(own);
  return own;
}

function copyOf(unit: FormUnit): FormUnit {
  return { ...copy({ ...unit, components: [], hooks: [] }), components: unit.components.map(ownCopy), hooks: unit.hooks.map(ownCopy) };
}

function ownCopy<T extends FormComponent | FormHook>(of: T): T {
  const made: T = copy(of);
  made.names = new Map(of.names);
  return made;
}
