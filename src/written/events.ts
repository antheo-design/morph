import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { Project } from '../analyzer/deps.js';
import { parseSource, print, traverse } from '../analyzer/parse.js';
import type { TypeOracle } from '../ir/oracle.js';
import type { GraphNode } from '../pipeline.js';
import { domElementType } from '../targets/shared/handles.js';
import type { WebTarget } from '../types.js';
import { changed, type Change } from './changes.js';

/**
 * What a handler takes of its event, read from the event itself: React's types say more of an event than the page's own do,
 * and the targets know `event.target.value`, in which a page and React are the same.
 *
 *     onChange={({ target }) => setName(target.value)}      onChange={(event) => setName(event.target.value)}
 *     onFocus={(e) => e.target.select()}                    onFocus={(e) => (e.target as HTMLInputElement).select()}
 */
export function eventsOut(nodes: readonly GraphNode[], project: Project, target: WebTarget, typesOf: (project: Project, nodes: readonly GraphNode[]) => TypeOracle): { nodes: GraphNode[]; project: Project } | null {
  const step = (from: { nodes: readonly GraphNode[]; project: Project }, changesOf: (node: GraphNode) => Change[]): { nodes: GraphNode[]; project: Project } => {
    const rewritten = new Map(from.project.rewritten);
    const out = from.nodes.map((node) => {
      const changes = node.css || node.data || !/\bon[A-Z]|Event(?:Handler)?\b/.test(node.code) ? [] : changesOf(node);
      if (!changes.length) return node;
      const code = changed(node.code, changes);
      rewritten.set(node.file, code);
      return { ...node, code };
    });
    return { nodes: out, project: { ...from.project, rewritten } };
  };
  const whole = step({ nodes, project }, (node) => wholeEvents(node.code, node.file));
  let oracle: TypeOracle | null = null;
  const typeAt = (file: string, node: t.Node): t.TSType | null => (oracle ??= typesOf(whole.project, whole.nodes)).typeOfExpression(file, node.loc);
  const out = step(whole, (node) => pageEvents(node.code, node.file, target, typeAt));
  return out.nodes.every((node, i) => node === nodes[i]) ? null : out;
}

const EVENT_TYPE = /^(?:Animation|Change|Clipboard|Composition|Drag|Focus|Form|Input|Invalid|Keyboard|Mouse|Pointer|Synthetic|Touch|Transition|UI|Wheel)Event$/;

/** The tag whose attribute a function is (`<input onChange={…}>`), with the attribute's name; null for one given to anything else. */
function givenTo(path: NodePath<t.Function>): { tag: string; name: string } | null {
  const attribute = path.parentPath?.isJSXExpressionContainer() ? path.parentPath.parentPath : null;
  if (!attribute?.isJSXAttribute() || !t.isJSXIdentifier(attribute.node.name) || !/^on[A-Z]/.test(attribute.node.name.name)) return null;
  const { name: tag } = attribute.parent as t.JSXOpeningElement;
  return t.isJSXIdentifier(tag) && /^[a-z]/.test(tag.name) ? { tag: tag.name, name: attribute.node.name.name } : null;
}

/** React's type of an event that a parameter is given (`e: FocusEvent<HTMLInputElement>`), with the element it names. */
function eventType(param: t.Node | undefined): { name: string; element: t.TSType | null } | null {
  const type = t.isIdentifier(param) || t.isObjectPattern(param) ? param.typeAnnotation : null;
  const reference = t.isTSTypeAnnotation(type) ? type.typeAnnotation : null;
  if (!t.isTSTypeReference(reference)) return null;
  const { typeName } = reference;
  const name = t.isIdentifier(typeName) ? typeName.name : typeName.type === 'TSQualifiedName' ? typeName.right.name : '';
  return EVENT_TYPE.test(name) ? { name, element: reference.typeParameters?.params[0] ?? null } : null;
}

/** The names a pattern gives, each with the way to its value; null when there is more to it than that. */
function leaves(pattern: t.ObjectPattern, way: string): { name: string; way: string }[] | null {
  const out: { name: string; way: string }[] = [];
  for (const one of pattern.properties) {
    if (!t.isObjectProperty(one) || one.computed || !t.isIdentifier(one.key)) return null;
    const at = `${way}.${one.key.name}`;
    const inner = t.isIdentifier(one.value) ? [{ name: one.value.name, way: at }] : t.isObjectPattern(one.value) ? leaves(one.value, at) : null;
    if (!inner) return null;
    out.push(...inner);
  }
  return out;
}

/** The changes that give handlers the event where they take it apart as it comes in. */
function wholeEvents(code: string, file: string): Change[] {
  const changes: Change[] = [];
  const words = new Set(code.match(/[\w$]+/g));
  const event = ['event', 'domEvent', 'handledEvent'].find((name) => !words.has(name)) ?? 'eventGiven';
  traverse(parseSource(code, file), {
    Function(path) {
      const [param] = path.node.params;
      if (!t.isObjectPattern(param) || !(eventType(param) ?? givenTo(path))) return;
      const names = leaves(param, event);
      if (!names) return;
      const start = param.start ?? 0;
      changes.push({ start, end: param.typeAnnotation?.start ?? param.end ?? 0, text: event });
      // what a function inside reads later, or what stands behind an `await`, is the value there was when the event came
      const isLate = path.node.async || path.node.generator;
      const kept: string[] = [];
      for (const { name, way } of names) {
        const binding = path.scope.getBinding(name);
        if (!binding) continue;
        const reads = binding.referencePaths;
        if (isLate || binding.constantViolations.length || reads.some((read) => read.getFunctionParent() !== path || !read.isIdentifier())) kept.push(`${binding.constantViolations.length ? 'let' : 'const'} ${name} = ${way};`);
        else for (const read of reads) changes.push({ start: read.node.start ?? 0, end: read.node.end ?? 0, text: t.isObjectProperty(read.parent) && read.parent.shorthand ? `${name}: ${way}` : way });
      }
      if (!kept.length) return;
      const { body } = path.node;
      const at = body.start ?? 0;
      if (t.isBlockStatement(body)) changes.push({ start: at + 1, end: at + 1, text: ` ${kept.join(' ')}` });
      else {
        const from = code.indexOf('=>', param.end ?? 0) + 2;
        const end = path.node.end ?? 0;
        changes.push({ start: from, end: from, text: ` { ${kept.join(' ')} return (` }, { start: end, end, text: '); }' });
      }
    },
  });
  return changes;
}

/** What React's events have and the page's do not, as the page says it; `persist` has nothing left to do since React 17. */
const REACT_ONLY: Record<string, string> = { persist: 'void 0', isDefaultPrevented: 'defaultPrevented', isPropagationStopped: 'cancelBubble' };

/** What a handler is given: React's name of the event, and what it says the element is; `by` tells who says so. */
interface Given {
  event: string;
  element: t.TSType | null;
  by: 'parameter' | 'type' | 'tag' | 'component';
}

function givenEvent(path: NodePath<t.Function>): Given | null {
  const type = eventType(path.node.params[0]);
  if (type) return { event: type.name, element: type.element, by: 'parameter' };
  const { parent } = path;
  const holder = t.isVariableDeclarator(parent) && t.isIdentifier(parent.id) && t.isTSTypeAnnotation(parent.id.typeAnnotation) ? parent.id.typeAnnotation.typeAnnotation : null;
  if (t.isTSTypeReference(holder)) {
    const name = (t.isIdentifier(holder.typeName) ? holder.typeName : holder.typeName.right).name.replace(/Handler$/, '');
    return EVENT_TYPE.test(name) ? { event: name, element: holder.typeParameters?.params[0] ?? null, by: 'type' } : null;
  }
  const given = givenTo(path);
  if (given) return { event: /^onChange/.test(given.name) ? 'ChangeEvent' : /^on(?:Focus|Blur)/.test(given.name) ? 'FocusEvent' : 'other', element: domElementType(given.tag), by: 'tag' };
  const attribute = path.parentPath?.isJSXExpressionContainer() ? path.parentPath.parent : null;
  return t.isJSXAttribute(attribute) && t.isJSXIdentifier(attribute.name) && /^on[A-Z]/.test(attribute.name.name) ? { event: 'other', element: null, by: 'component' } : null;
}

const FIELD = /^HTML(?:Input|TextArea|Select)Element$/;

/** The changes that ask an event of the page for what React's gave, with the types React has for it. */
function pageEvents(code: string, file: string, target: WebTarget, typeAt: (file: string, node: t.Node) => t.TSType | null): Change[] {
  const changes: Change[] = [];
  const isTyped = !/\.jsx?$/.test(file);
  const put = (node: t.Node, text: string): void => void changes.push({ start: node.start ?? 0, end: node.end ?? 0, text });
  traverse(parseSource(code, file), {
    Function(path) {
      const [param] = path.node.params;
      const given = t.isIdentifier(param) ? givenEvent(path) : null;
      if (!given || !t.isIdentifier(param)) return;
      // (a change is another event of the page than the one React listens to: the targets say so where it is asked for)
      const isSame = given.by === 'tag' ? given.event !== 'ChangeEvent' : given.by !== 'component' && !/^(?:Change|Form|Synthetic)Event$/.test(given.event);
      const waits: number[] = [];
      path.traverse({ AwaitExpression: ({ node }) => void waits.push(node.start ?? 0) });
      for (const { node: read, parentPath: at } of path.scope.getBinding(param.name)?.referencePaths ?? []) {
        if (!at || !(at.isMemberExpression() || at.isOptionalMemberExpression()) || at.node.object !== read || at.node.computed || !t.isIdentifier(at.node.property)) continue;
        const { name } = at.node.property;
        if (name === 'nativeEvent' && isSame) put(at.node, t.isTSAsExpression(at.parent) ? `(${param.name} as Event)` : param.name);
        else if (given.by !== 'component' && name in REACT_ONLY && t.isCallExpression(at.parent) && at.parent.callee === at.node) put(at.parent, name === 'persist' ? REACT_ONLY[name]! : `${param.name}.${REACT_ONLY[name]}`);
        else if (isTyped && !t.isTSAsExpression(at.parent) && /^(?:target|currentTarget|relatedTarget)$/.test(name)) {
          const isLate = at.getFunctionParent() !== path || waits.some((one) => one < (read.start ?? 0));
          const as = typeSaid(name, given, isLate, target, () => typeAt(file, at.node));
          if (as) put(at.node, `(${print(at.node)} as ${as})`);
        }
      }
    },
  });
  return changes;
}

/** The type that has to be written for an element of an event, where neither the page's types nor the target give it. */
function typeSaid(name: string, given: Given, isLate: boolean, target: WebTarget, typeHere: () => t.TSType | null): string | null {
  const element = given.element && print(given.element);
  if (given.by === 'component') {
    // (only Svelte gives the handler of a component the types of its own elements)
    const type = target === 'svelte' && name !== 'relatedTarget' ? typeHere() : null;
    const parts = t.isTSIntersectionType(type) ? type.types.map((part) => print(part)).filter((part) => part !== 'EventTarget') : [];
    return parts.length === 1 ? parts[0]! : null;
  }
  if (name === 'relatedTarget') return given.event === 'FocusEvent' ? 'Element | null' : null;
  // (a parameter's type names the element, and so does a tag; what the type of a function names is lost in Vue and Angular)
  if (name === 'currentTarget') return given.by === 'type' && target !== 'svelte' ? element : null;
  if (!element || !/^(?:Change|Focus)Event$/.test(given.event)) return null;
  // (Angular types the target of a handler written in the markup by itself)
  if (target === 'angular') return given.by === 'tag' || (given.by === 'parameter' && given.event === 'ChangeEvent') ? null : element;
  if (given.event === 'FocusEvent') return element;
  if (target === 'vue') return given.by === 'type' ? element : null;
  // Svelte reads the element a listener is on, which is the field, while the event is there; once it is over there is none
  return given.by !== 'type' && FIELD.test(element) && !isLate ? null : element;
}
