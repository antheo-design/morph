import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { Project } from '../analyzer/deps.js';
import { parseSource, traverse } from '../analyzer/parse.js';
import type { TypeOracle } from '../ir/oracle.js';
import type { GraphNode } from '../pipeline.js';
import type { Diagnostic } from '../types.js';
import { changed, type Change } from './changes.js';
import { importedNames } from './exports.js';

/**
 * React 19's forms that a function takes, in what a page has for them: `action` on a form is an address everywhere else.
 *
 *     <form action={save}>             <form onSubmit={(event) => { event.preventDefault(); sendForm(event.currentTarget, save); }}>
 *     <button formAction={remove}>     <button onClick={(event) => { … sendForm(form, remove); }}>
 *
 * Where a component of the conversion asks for its form's `useFormStatus()`, a form has that as a state and gives it to
 * what is inside it. `sendForm` and the rest are written out with React's other hooks (web-packages.ts).
 */
export function formsOut(nodes: readonly GraphNode[], project: Project, typesOf: (project: Project, nodes: readonly GraphNode[]) => TypeOracle, diagnostics: Diagnostic[]): { nodes: GraphNode[]; project: Project } | null {
  const asking = nodes.filter((node) => !node.css && !node.data && /<form\b|\bformAction\s*=/.test(node.code) && /\b(?:action|formAction)\s*=\s*\{/.test(node.code));
  if (!asking.length) return null;
  const hasStatus = nodes.some((node) => !node.css && !node.data && /\buseFormStatus\b/.test(node.code));
  let oracle: TypeOracle | undefined;
  const rewritten = new Map(project.rewritten);
  const codes = new Map<GraphNode, string>();
  for (const node of asking) {
    const own = sent(node, hasStatus, (at) => (oracle ??= typesOf(project, nodes)).functionKind(node.file, at.loc), diagnostics);
    if (own.length) codes.set(node, changed(node.code, own));
  }
  if (!codes.size) return null;
  const out = nodes.map((node) => {
    const code = codes.get(node);
    if (code === undefined) return node;
    rewritten.set(node.file, code);
    return { ...node, code };
  });
  return { nodes: out, project: { ...project, rewritten } };
}

type Kind = 'function' | 'maybe' | 'never';

const tagOf = (node: t.JSXOpeningElement): string => (t.isJSXIdentifier(node.name) ? node.name.name : '');
const attribute = (node: t.JSXOpeningElement, name: string): t.JSXAttribute | undefined => node.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name }));
const valueOf = (attr: t.JSXAttribute | undefined): t.Expression | null => (attr && t.isJSXExpressionContainer(attr.value) && t.isExpression(attr.value.expression) ? attr.value.expression : null);
const textIn = (attr: t.JSXAttribute | undefined): string | null => (attr && t.isStringLiteral(attr.value) ? attr.value.value : null);

/** The changes that send the forms of a file to the functions they name. */
function sent(node: GraphNode, hasStatus: boolean, kindOf: (at: t.Expression) => Kind, diagnostics: Diagnostic[]): Change[] {
  const { code, file, rel } = node;
  const ast = parseSource(code, file);
  const changes: Change[] = [];
  const names = importedNames(code, ast.program);
  const textOf = (n: t.Node): string => code.slice(n.start ?? 0, n.end ?? 0);
  const refuse = (at: t.Node, message: string): void => void diagnostics.push({ code: 'form-action', severity: 'error', message, file: rel, line: at.loc?.start.line });
  /** the setter of a form's state, for what is sent from inside it */
  const saying = new Map<t.Node, string>();
  const states = new Map<t.Node, string[]>();

  const kindOfAction = (value: t.Expression): Kind => (t.isStringLiteral(value) || t.isTemplateLiteral(value) ? 'never' : t.isFunction(value) ? 'function' : kindOf(value));
  /** `sendForm(form, action, { … })` with what this form asks for besides. */
  const send = (form: string, action: string, given: { kept?: string[]; said?: string; by?: string }): string => {
    const options = [given.kept?.length ? `kept: [${given.kept.map((name) => JSON.stringify(name)).join(', ')}]` : '', given.said ? `said: ${given.said}` : '', given.by ? `by: ${given.by}` : ''].filter(Boolean);
    return `${names.of('sendForm', 'react')}(${form}, ${action}${options.length ? `, { ${options.join(', ')} }` : ''});`;
  };

  const form = (path: NodePath<t.JSXElement>): void => {
    const { openingElement: opening } = path.node;
    const attr = attribute(opening, 'action');
    const action = valueOf(attr);
    const kind = action ? kindOfAction(action) : 'never';
    const isAsked = hasStatus && holdsComponents(path.node) && (kind !== 'never' || containsFormAction(path.node));
    const said = isAsked ? statusOf(path) : undefined;
    if (said === null) return refuse(opening, 'This form is drawn inside a callback, and something in it asks for useFormStatus(): put the form in a component of its own.');
    if (said) {
      saying.set(path.node, said.setter);
      const { Provider, first, last } = { Provider: names.of('FormStatusContext', 'react'), first: path.node.children[0]!, last: path.node.children.at(-1)! };
      changes.push({ start: first.start ?? 0, end: first.start ?? 0, text: `<${Provider}.Provider value={${said.name}}>` }, { start: last.end ?? 0, end: last.end ?? 0, text: `</${Provider}.Provider>` });
    }
    if (!attr || !action || kind === 'never') return;
    const { kept, isLeft } = keptFields(path.node);
    if (isLeft) return refuse(attr, `React empties this form when its action is done, but not the fields whose value the app holds (${isLeft}): give these a name, so they can be told apart, or empty the form in the action.`);
    const before = attribute(opening, 'onSubmit');
    const handler = valueOf(before);
    const by = hasNamedButton(path.node) ? '(event.nativeEvent as SubmitEvent).submitter' : undefined;
    const name = kind === 'maybe' ? names.fresh('formAction') : textOf(action);
    const steps = [
      ...(handler ? [`(${textOf(handler)})(event); if (event.defaultPrevented) return;`] : []),
      ...(kind === 'maybe' ? [`const ${name} = ${textOf(action)}; if (typeof ${name} !== 'function') return;`] : []),
      'event.preventDefault();',
      send('event.currentTarget', name, { ...(kept ? { kept } : {}), ...(said ? { said: said.setter } : {}), ...(by ? { by } : {}) }),
    ];
    const address = kind === 'maybe' ? ` action={typeof ${wrapped(action, textOf)} === 'string' ? ${textOf(action)} : undefined}` : '';
    if (before) changes.push({ start: before.start ?? 0, end: before.end ?? 0, text: '' });
    changes.push({ start: attr.start ?? 0, end: attr.end ?? 0, text: `onSubmit={(event) => { ${steps.join(' ')} }}${address}` });
  };

  const button = (path: NodePath<t.JSXElement>): void => {
    const { openingElement: opening } = path.node;
    const attr = attribute(opening, 'formAction');
    const action = valueOf(attr);
    if (!attr || !action || kindOfAction(action) === 'never') return;
    const around = path.findParent((p) => t.isJSXElement(p.node) && tagOf(p.node.openingElement) === 'form')?.node as t.JSXElement | undefined;
    if (!around) return refuse(attr, 'The form this formAction sends is in another component: write the button inside its <form>.');
    if (attribute(around.openingElement, 'onSubmit')) return refuse(attr, 'This form has an onSubmit besides the formAction of its button, and React runs both: do in the action what onSubmit does.');
    const { kept, isLeft } = keptFields(around);
    if (isLeft) return refuse(attr, `React empties this form when its action is done, but not the fields whose value the app holds (${isLeft}): give these a name, so they can be told apart.`);
    const before = attribute(opening, 'onClick');
    const handler = valueOf(before);
    const said = saying.get(around);
    const by = attribute(opening, 'name') ? 'event.currentTarget' : undefined;
    const checked = attribute(opening, 'formNoValidate') || attribute(around.openingElement, 'noValidate') ? '' : 'if (!form.reportValidity()) return; ';
    const steps = [...(handler ? [`(${textOf(handler)})(event); if (event.defaultPrevented) return;`] : []), `const { form } = event.currentTarget; if (!form) return; event.preventDefault(); ${checked}${send('form', textOf(action), { ...(kept ? { kept } : {}), ...(said ? { said } : {}), ...(by ? { by } : {}) })}`];
    if (before) changes.push({ start: before.start ?? 0, end: before.end ?? 0, text: '' });
    changes.push({ start: attr.start ?? 0, end: attr.end ?? 0, text: `onClick={(event) => { ${steps.join(' ')} }}` });
  };

  /** A state of the component around a form; null when the form is in a callback of it. */
  function statusOf(path: NodePath<t.JSXElement>): { name: string; setter: string } | null {
    const fn = path.getFunctionParent();
    const id = fn && (t.isFunctionDeclaration(fn.node) ? fn.node.id : t.isVariableDeclarator(fn.parent) ? fn.parent.id : null);
    const isComponent = fn && ((t.isIdentifier(id) && /^[A-Z]/.test(id.name)) || t.isExportDefaultDeclaration(fn.parent) || (t.isCallExpression(fn.parent) && /\b(?:memo|forwardRef)$/.test(textOf(fn.parent.callee))));
    if (!isComponent) return null;
    const status = { name: names.fresh('formStatus'), setter: names.fresh('setFormStatus') };
    states.set(fn.node, [...(states.get(fn.node) ?? []), `const [${status.name}, ${status.setter}] = ${names.of('useState', 'react')}<${names.of('FormStatus', 'react', true)}>(${names.of('FORM_AT_REST', 'react')});`]);
    return status;
  }

  traverse(ast, {
    JSXElement(path) {
      const tag = tagOf(path.node.openingElement);
      if (tag === 'form') form(path);
      else if (tag === 'button' || tag === 'input') button(path);
      else if (attribute(path.node.openingElement, 'formAction')) refuse(path.node.openingElement, `<${textOf(path.node.openingElement.name)}> takes a formAction: write it on the <button> of the form.`);
    },
  });
  for (const [fn, made] of states) {
    const { body } = fn as t.Function;
    const start = t.isBlockStatement(body) ? (body.start ?? 0) + 1 : code.lastIndexOf('=>', body.start ?? 0) + 2;
    changes.push({ start, end: start, text: t.isBlockStatement(body) ? ` ${made.join(' ')}` : ` { ${made.join(' ')} return` });
    if (!t.isBlockStatement(body)) changes.push({ start: fn.end ?? 0, end: fn.end ?? 0, text: '; }' });
  }
  return changes.length ? [...changes, names.change()] : [];
}

/** An expression as the operand of `typeof`. */
const wrapped = (node: t.Expression, textOf: (n: t.Node) => string): string => (t.isIdentifier(node) || t.isMemberExpression(node) || t.isOptionalMemberExpression(node) ? textOf(node) : `(${textOf(node)})`);

function elementsIn(form: t.JSXElement): t.JSXOpeningElement[] {
  const out: t.JSXOpeningElement[] = [];
  t.traverseFast(form, (n) => void (t.isJSXOpeningElement(n) && n !== form.openingElement && out.push(n)));
  return out;
}

/** Something in a form may be a component, which can ask what the form is doing. */
function holdsComponents(form: t.JSXElement): boolean {
  let holds = false;
  for (const child of form.children) t.traverseFast(child, (n) => void (holds ||= (t.isJSXOpeningElement(n) && !/^[a-z]/.test(tagOf(n))) || t.isIdentifier(n, { name: 'children' })));
  return holds;
}

const containsFormAction = (form: t.JSXElement): boolean => elementsIn(form).some((one) => attribute(one, 'formAction'));
const hasNamedButton = (form: t.JSXElement): boolean => elementsIn(form).some((one) => /^(?:button|Button)$/.test(tagOf(one)) && attribute(one, 'name'));

/** The fields of a form whose value the app holds, which React leaves as they are; `isLeft` is one that has no name. */
function keptFields(form: t.JSXElement): { kept: string[] | null; isLeft: string | null } {
  const fields = elementsIn(form).filter((one) => !/^(?:button|option|form|label|li|meter|progress|data)$/.test(tagOf(one)));
  const isHeld = (one: t.JSXOpeningElement): boolean => (attribute(one, 'value') || attribute(one, 'checked')) !== undefined && (attribute(one, 'onChange') || attribute(one, 'onValueChange') || attribute(one, 'readOnly')) !== undefined;
  const held = fields.filter(isHeld);
  const nameless = held.find((one) => textIn(attribute(one, 'name')) === null && textIn(attribute(one, 'id')) === null);
  return nameless ? { kept: null, isLeft: `line ${nameless.loc?.start.line ?? 0}` } : { kept: held.map((one) => textIn(attribute(one, 'name')) ?? textIn(attribute(one, 'id'))!), isLeft: null };
}
