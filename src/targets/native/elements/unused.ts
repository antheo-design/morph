import type { Binding } from '@babel/traverse';
import * as t from '@babel/types';
import { attributeName, bare, isQuiet, valueOfAttribute, type FileView } from './file.js';
import { isInTree, removeStatement } from './statements.js';

/**
 * Attributes a phone has nothing for are left out (`onDrop`, `onWheel`, the ids of `aria-describedby`), and with them what
 * only they used: such a function reads fields no event has here, and a strict project refuses a name nobody reads.
 */

/** The local names that attributes read, before any is taken away. What gives an element its look is not among them. */
export function namesInAttributes(view: FileView): Set<Binding> {
  const found = new Set<Binding>();
  for (const { node, tag, scope } of view.elements) {
    if (tag === null) continue;
    for (const attribute of node.openingElement.attributes) {
      if (t.isJSXAttribute(attribute) && !/^(?:class(?:Name)?|style|children)$/.test(attributeName(attribute))) namesIn(valueOfAttribute(attribute), scope, found);
    }
  }
  return found;
}

/** The local names a piece of code reads, and those that the functions among them read. */
export function namesIn(root: t.Node, scope: Binding['scope'], into: Set<Binding>): void {
  t.traverseFast(root, (n) => {
    const binding = t.isIdentifier(n) ? scope.getBinding(n.name) : undefined;
    if (!binding || into.has(binding) || binding.scope.path.isProgram() || binding.kind === 'param') return;
    into.add(binding);
    if (isFunctionBinding(binding) || isPlainValue(binding)) namesIn(binding.path.node, binding.scope, into);
  });
}

function isFunctionBinding(binding: Binding): boolean {
  const { node } = binding.path;
  if (t.isFunctionDeclaration(node)) return true;
  if (!t.isVariableDeclarator(node) || !t.isIdentifier(node.id) || !node.init) return false;
  const value = bare(node.init);
  return t.isFunction(value) || (t.isCallExpression(value) && t.isIdentifier(value.callee, { name: 'useCallback' }));
}

/** `const describedBy = error ? errorId : undefined`: working it out does nothing else. */
function isPlainValue(binding: Binding): boolean {
  const { node } = binding.path;
  if (!t.isVariableDeclarator(node) || !t.isIdentifier(node.id) || !node.init) return false;
  return isQuiet(node.init);
}

/**
 * Removes those of them that nothing reads any more, until nothing changes. A value may be what a style hangs on
 * (`data-shown={shown ? '' : undefined}`), so it can only go once the styles are written: until then, `functions` alone.
 */
export function removeUnused(view: FileView, names: ReadonlySet<Binding>, which: 'functions' | 'all'): void {
  const left = new Set([...names].filter((binding) => which === 'all' || isFunctionBinding(binding)));
  for (let again = true; again && left.size; ) {
    again = false;
    const read = namesRead(view);
    for (const binding of left) {
      if (read.has(binding.identifier.name) || !isInTree(binding.path) || !drop(binding)) continue;
      left.delete(binding);
      again = true;
    }
  }
}

function drop(binding: Binding): boolean {
  const { path, identifier } = binding;
  const { node } = path;
  // something still sets it: `total += 1`
  if (binding.constantViolations.some((set) => isInTree(set))) return false;
  if (isFunctionBinding(binding) || isPlainValue(binding)) {
    const declaration = path.isVariableDeclarator() ? path.parentPath : path;
    if (declaration.isVariableDeclaration() && declaration.node.declarations.length > 1) path.remove();
    else removeStatement(declaration);
    return true;
  }
  if (!t.isVariableDeclarator(node)) return false;
  // `const [dragging, setDragging] = useState(false)` with nobody left to set it
  if (t.isArrayPattern(node.id)) {
    const at = node.id.elements.findIndex((e) => e === identifier);
    if (at <= 0) return false;
    node.id.elements[at] = null;
    while (node.id.elements.at(-1) === null) node.id.elements.pop();
    return true;
  }
  if (!t.isIdentifier(node.id) || !t.isCallExpression(node.init) || !t.isIdentifier(node.init.callee) || !/^use(?:Ref|Id|Memo)$/.test(node.init.callee.name)) return false;
  path.remove();
  return true;
}

/** The names a file reads outside the function that has the name: a function that only calls itself is not used. */
function namesRead(view: FileView): Set<string> {
  const read = new Set<string>();
  view.program.traverse({
    'Identifier|JSXIdentifier'(path) {
      if (!path.isReferenced()) return;
      const { name } = path.node as t.Identifier;
      const own = path.findParent((p) => (p.isFunctionDeclaration() && p.node.id?.name === name) || (p.isVariableDeclarator() && t.isIdentifier(p.node.id, { name })));
      if (!own) read.add(name);
    },
  });
  return read;
}
