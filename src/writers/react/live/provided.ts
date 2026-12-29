import * as t from '@babel/types';
import type { FormComponent, FormHook, FormStep, FormUnit } from '../../../form/types.js';
import { walkUnit } from '../../../form/walk.js';
import { hookName } from './hook-names.js';
import type { Found, Hooks } from './hooks.js';
import { means, pathTo } from './paths.js';
import type { Asked } from './remedy.js';

type Provide = Extract<FormStep, { kind: 'provide' }>;
type Call = Extract<FormStep, { kind: 'hook' }>;

/**
 * Elsewhere any code that runs while a component is set up can provide a context (`provideSidebar({ … })`). In React the
 * component has to put the provider around its view, so a hook that provides gives the value back and its caller does that:
 *
 *   provides what it gives back      const carousel = useProvideCarousel(…);           <CarouselContext.Provider value={carousel}>
 *   gives something else back        const [{ picked }, group] = useProvideGroup(…);   <GroupContext.Provider value={group}>
 *   only provides its parameter      the caller provides it, and the hook is not called
 */
export function provided(unit: FormUnit, hooks: Hooks, asked: Asked): void {
  /** hooks that were called before and may not be any more */
  const left = new Set([...unit.hooks, ...unit.components].flatMap((of) => of.steps.flatMap((s) => (s.kind === 'hook' && t.isIdentifier(s.call.callee) ? [s.call.callee.name] : []))));
  for (const of of [...unit.hooks, ...unit.components]) of.steps = of.steps.flatMap((s) => (s.kind === 'hook' ? called(s, of, unit, hooks, asked) : [s]));
  // the files that call a hook go by its form as it was read, so what it gives back is decided on that one here too
  unit.hooks.forEach((h, i) => givesBack(h, hooks.gives(hooks.unit.hooks[i]!, hooks.unit).same, unit, asked));
  const used = new Set<string>();
  walkUnit(unit, { name: (n) => void used.add(n.name) });
  unit.imports = unit.imports.filter((i) => used.has(i.local) || !left.has(i.local));
}

function called(s: Call, of: FormComponent | FormHook, unit: FormUnit, hooks: Hooks, asked: Asked): FormStep[] {
  const found = hooks.called(s.call);
  if (found === 'unseen') {
    const { name } = s.call.callee as t.Identifier;
    const renamed = hookName(name) === name ? '' : ` Once that file is written the hook is called ${hookName(name)}.`;
    asked.note('react-hook-outside', `${name} is in a file whose form was not given. If it provides a context, this component has to put the provider around its view.${renamed}`, s.at);
  }
  if (!found || found === 'unseen') return [s];
  const { contexts, same, plain } = hooks.gives(found.hook, found.unit);
  if (!contexts.length) return [s];
  const locals = contexts.map((c) => localContext(c, found, unit, asked));
  const provide = (context: string, value: t.Expression): Provide => ({ kind: 'provide', context, value, at: s.at });
  const [argument] = s.call.arguments;
  if (plain && !s.pattern && t.isExpression(argument)) return [provide(locals[0]!, argument)];

  const nameFor = (context: string): string => {
    const name = asked.names.within(of, plainName(context));
    of.names.set(name, 'hook');
    return name;
  };
  if (same) {
    const whole = t.isIdentifier(s.pattern) ? s.pattern.name : nameFor(locals[0]!);
    const call: Call = { ...s, names: [whole], pattern: t.identifier(whole) };
    const apart: FormStep[] = s.pattern && !t.isIdentifier(s.pattern) ? [{ kind: 'taken', pattern: s.pattern, names: s.names, value: t.identifier(whole), at: s.at }] : [];
    return [call, ...apart, provide(locals[0]!, t.identifier(whole))];
  }
  const values = locals.map(nameFor);
  const pattern = t.arrayPattern([s.pattern as t.PatternLike | null, ...values.map((v) => t.identifier(v))]);
  return [{ ...s, names: [...s.names, ...values], pattern }, ...values.map((v, i) => provide(locals[i]!, t.identifier(v)))];
}

/** `SidebarContext`, `groupKey`: what is in it is called `sidebar`, `group`. */
function plainName(context: string): string {
  const name = context.replace(/_?(?:Context|Key|CONTEXT|KEY)$/, '') || context;
  return /^[A-Z0-9_]+$/.test(name) ? name.toLowerCase().replace(/_+([a-z0-9])/g, (_, c: string) => c.toUpperCase()) : name.charAt(0).toLowerCase() + name.slice(1);
}

/** The name the calling file has for a context, which it may have to import first. */
function localContext(context: { name: string; unit: FormUnit }, found: Found, unit: FormUnit, asked: Asked): string {
  if (found.from === null && context.unit === found.unit) return context.name;
  // a file that only hands the hook on does not hand on the context
  const from = context.unit === found.unit && means(found.from!, unit.file, found.unit.file) ? found.from! : pathTo(context.unit.file, unit.file);
  const there = unit.imports.find((i) => i.from === from && i.imported === context.name && !i.typeOnly);
  if (there) return there.local;
  const local = asked.names.fresh(context.name);
  unit.imports.push({ from, imported: context.name, local, typeOnly: false });
  return local;
}

/** Takes what a hook provides out of its steps and into what it gives back. */
function givesBack(h: FormHook, same: boolean, unit: FormUnit, asked: Asked): void {
  const all = h.steps.filter((s): s is Provide => s.kind === 'provide');
  if (!all.length) return;
  for (const s of all) {
    if (s.given) asked.refuse('react-hook-provides', `${h.name} provides ${s.context} only sometimes. In React the component has the provider around its view, or it does not.`, s.at);
    if (s.context.includes('.')) asked.refuse('react-hook-provides', `${h.name} provides ${s.context}, a context without a name of its own that its callers could import.`, s.at);
  }
  h.steps = h.steps.filter((s) => s.kind !== 'provide');
  if (same) h.returns = all[0]!.value;
  else h.returns = t.arrayExpression([h.returns ?? t.identifier('undefined'), ...all.map((s) => s.value)]);
  if (!same || h.returnType?.type === 'TSVoidKeyword') delete h.returnType;
  if (!h.exported && !h.exportedAs) return;
  for (const s of all) handOut(s.context, unit);
  const how = same ? 'gives back what it provides' : 'gives back a list: what it gave back before, and then what it provides';
  asked.note('react-hook-provides', `A hook of React cannot provide a context, so ${h.name} ${how}. The component that calls it needs <${all.map((s) => s.context).join('> and <')}.Provider> around its view; Morph writes that where it is given the form of this file.`, h.at);
}

/** Exports a context, which the files that call the hook need. */
function handOut(context: string, unit: FormUnit): void {
  const own = unit.contexts.find((c) => c.name === context);
  if (own) own.exported = true;
  const isOut = unit.module.some((s) => t.isExportNamedDeclaration(s) && !s.source && s.specifiers.some((x) => t.isExportSpecifier(x) && x.local.name === context));
  if (!own && !isOut) unit.module.push(t.exportNamedDeclaration(null, [t.exportSpecifier(t.identifier(context), t.identifier(context))]));
}
