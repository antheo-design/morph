import * as t from '@babel/types';
import type { RenderParam } from '../../ir/render-props.js';

/**
 * Markup a parent passes as a value, on Angular: a `TemplateRef` input. A render prop (`actions={(picked) => <Bar />}`)
 * is a template with a typed context the component fills (`*ngTemplateOutlet="actions(); context: { picked: rows }"`);
 * markup passed to a node prop (`art={<Drawing />}`, or `art={ink ? <Drawing /> : undefined}`) is a template the
 * component renders where the prop goes, and tests like the value React tested.
 */

/** `TemplateRef<{ picked: Row[] }>`: the template a render prop takes, its context named as the prop's type names the parameters. */
export function renderTemplateType(params: RenderParam[], type: (t: t.TSType | null) => t.TSType | null, api: (name: string) => string): t.TSType {
  const members = params.map((p) => {
    const sig = t.tsPropertySignature(t.identifier(p.name), t.tsTypeAnnotation(type(p.type) ?? t.tsUnknownKeyword()));
    sig.optional = p.optional;
    return sig;
  });
  return t.tsTypeReference(t.identifier(api('TemplateRef')), t.tsTypeParameterInstantiation([t.tsTypeLiteral(members)]));
}

/** A node prop's type, which also takes a template of markup (`… | TemplateRef<unknown>`). */
export function withTemplate(type: t.TSType | null, api: (name: string) => string): t.TSType {
  const template = t.tsTypeReference(t.identifier(api('TemplateRef')), t.tsTypeParameterInstantiation([t.tsUnknownKeyword()]));
  if (!type) return template;
  const members = t.isTSUnionType(type) ? type.types : [type];
  // (a component that tells markup apart already took templates where React took a ReactNode)
  if (members.some((m) => t.isTSTypeReference(m) && t.isIdentifier(m.typeName, { name: api('TemplateRef') }))) return type;
  return t.tsUnionType([...members, template]);
}

/**
 * The `let-` bindings of a consumer's `<ng-template>` for a render function's parameters: each parameter named as the
 * consumer named it, read from the context key the component's type names (`let-rows="picked"`). A destructured
 * parameter (`({ id, label }) =>`) reads its object, then a `@let` per name. Null when a parameter has another shape.
 */
export function templateLets(fn: t.ArrowFunctionExpression | t.FunctionExpression, params: RenderParam[], alloc: (name: string) => string): { lets: string[]; locals: string[]; names: string[] } | null {
  const lets: string[] = [];
  const locals: string[] = [];
  const names: string[] = [];
  for (const [i, p] of fn.params.entries()) {
    const key = params[i]?.name;
    if (!key) return null;
    if (t.isIdentifier(p)) {
      lets.push(`let-${p.name}="${key}"`);
      names.push(p.name);
      continue;
    }
    if (t.isObjectPattern(p) && p.properties.every((x) => t.isObjectProperty(x) && !x.computed && t.isIdentifier(x.key) && t.isIdentifier(x.value))) {
      const holder = alloc(key);
      lets.push(`let-${holder}="${key}"`);
      names.push(holder);
      for (const x of p.properties as t.ObjectProperty[]) {
        const name = (x.value as t.Identifier).name;
        locals.push(`@let ${name} = ${holder}.${(x.key as t.Identifier).name};`);
        names.push(name);
      }
      continue;
    }
    return null;
  }
  return { lets, locals, names };
}
