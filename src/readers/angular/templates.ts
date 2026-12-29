import { TmplAstBoundAttribute, TmplAstElement, TmplAstTemplate, TmplAstText } from '@angular/compiler';
import * as t from '@babel/types';
import type { Meaning } from '../../form/live/meaning.js';
import { id, member } from '../../form/live/tree.js';
import { innerType } from './setup.js';
import { unwrap } from '../../form/scope.js';
import type { FormNode } from '../../form/types.js';
import type { InputFacts } from './project.js';
import type { Around, View } from './view.js';

type Slot = Extract<FormNode, { kind: 'component' }>['slots'][number];

/**
 * Markup that one component hands to another as a value. `<ng-template #row let-x="item">` is that markup with the names it
 * uses for what it is given, `[row]="row"` hands it on, and `*ngTemplateOutlet="row(); context: { item: x }"` shows it with
 * values. In the form the second is a slot of the component and the third the place that shows it.
 */

/** An outlet, whichever way it is written; null when there is none here. */
export function outletNode(n: TmplAstElement | TmplAstTemplate, around: Around, view: View): FormNode[] | null {
  if (!view.matches(n).some((m) => m.is === 'package' && m.name === 'NgTemplateOutlet' && m.from === '@angular/common')) return null;
  const isStar = n instanceof TmplAstTemplate;
  const attributes = isStar ? n.templateAttrs : [...n.attributes, ...n.inputs];
  const [inner, ...more] = isStar ? n.children : [n];
  const isBare = inner instanceof TmplAstElement && inner.name === 'ng-container' && !more.length && !inner.references.length && !inner.outputs.length && (!isStar || !(inner.attributes.length + inner.inputs.length)) && inner.children.every((c) => c instanceof TmplAstText && !c.value.trim());
  const given = new Map(attributes.map((a) => [a.name, a]));
  const [shown, context] = [given.get('ngTemplateOutlet'), given.get('ngTemplateOutletContext')];
  if (!isBare || !(shown instanceof TmplAstBoundAttribute) || given.size !== (context ? 2 : 1) || (context && !(context instanceof TmplAstBoundAttribute))) return null;
  const code = view.o.template.code.expression(shown.value);
  const meaning = code && view.meaning(code, around);
  if (meaning?.is !== 'slot') return null;
  view.report.took(n, inner, shown, ...(context ? [context] : []), ...(inner.children as []));
  view.code.tookChain(code!);
  const values = context instanceof TmplAstBoundAttribute ? view.value(context.value, around) : null;
  if (values && !t.isObjectExpression(unwrap(values))) view.report.loseAll('angular-template-context', 'What this template is given is not written out here, so which names it finds cannot be told.', context as TmplAstBoundAttribute);
  return [{ kind: 'slot', name: view.o.showsMarkup(meaning.prop, values !== null), args: values ? [values] : [], fallback: [], at: view.at(n) }];
}

/** `<ng-template #row let-x="item">`, waiting for the tag that hands it on. */
export interface Waiting {
  node: TmplAstTemplate;
  around: Around;
}

export function isNamed(n: TmplAstTemplate): boolean {
  return n.tagName === 'ng-template' && n.references.length === 1 && !n.references[0]!.value && !(n.attributes.length + n.inputs.length + n.outputs.length + n.templateAttrs.length);
}

/** `[row]="row"`: the template as a slot. Null when what is given is something else. */
export function slotOf(input: InputFacts, a: TmplAstBoundAttribute, around: Around, view: View): Slot | null {
  const code = view.o.template.code.expression(a.value);
  const name = code && unwrap(code);
  if (!t.isIdentifier(name) || around.locals.has(name.name)) return null;
  const waiting = view.takeTemplate(name.name, around);
  if (!waiting) return null;
  const { node } = waiting;
  view.report.took(code, name, node, ...node.references, ...node.variables);
  const context = view.local('context', around);
  const locals = new Map<string, Meaning>(around.locals);
  for (const v of node.variables) locals.set(v.name, { is: 'value', value: member(id(context), v.value || '$implicit') });
  const held = innerType(input.type?.type ?? null);
  const shapes = held ? new Map(around.shapes).set(context, view.o.site.shapes.ofType({ type: held, file: input.type!.file })) : around.shapes;
  return { name: input.react, args: node.variables.length ? [context] : [], children: view.nodes(node.children, { ...around, locals, shapes, inBlock: true, inList: true }) };
}
