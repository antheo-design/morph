import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../../analyzer/parse.js';
import type { NativeContext } from '../plan.js';

/** The packages Motion comes in. Its names are the same in all of them. */
export const isMotionPackage = (source: string): boolean => /^(?:framer-motion|motion)(?:\/|$)/.test(source);

/** Where a name of Motion lives in the output: a helper, or a package, with its name there. */
interface Home {
  helper?: string;
  from?: string;
  name?: string;
}

const at = (helper: string, names: readonly string[]): [string, Home][] => names.map((name) => [name, { helper }]);

const HOMES: ReadonlyMap<string, Home> = new Map<string, Home>([
  ...at('motion-value', ['motionValue', 'isMotionValue', 'MotionValue']),
  ...at('motion-hooks', ['useMotionValue', 'useTransform', 'useSpring', 'useFollowValue', 'useVelocity', 'useTime', 'useMotionTemplate', 'useMotionValueEvent', 'useAnimationFrame', 'useCycle', 'transform']),
  ...at('motion-animate', ['animate', 'useAnimate', 'useAnimationControls', 'animationControls', 'stagger']),
  ['useAnimation', { helper: 'motion-animate', name: 'useAnimationControls' }],
  ['AnimationPlaybackControls', { helper: 'motion-animate', name: 'Playback' }],
  ...at('motion-config', ['MotionConfig', 'LazyMotion', 'domAnimation', 'domMax', 'domMin']),
  ...at('motion-in-view', ['useInView']),
  ...at('motion-scroll', ['useScroll']),
  ...at('motion-presence', ['AnimatePresence', 'AnimatePresenceProps', 'usePresence', 'useIsPresent']),
  ...at('motion-ease', ['cubicBezier', 'steps', 'mirrorEasing', 'reverseEasing', 'easeIn', 'easeOut', 'easeInOut', 'circIn', 'circOut', 'circInOut', 'backIn', 'backOut', 'backInOut', 'anticipate', 'Easing', 'EasingFunction', 'BezierDefinition']),
  ...at('motion-types', ['Transition', 'ValueTransition', 'Orchestration', 'Target', 'TargetAndTransition', 'TargetResolver', 'Variant', 'Variants', 'VariantLabels', 'AnimationControls', 'LegacyAnimationControls', 'ViewportOptions', 'MotionStyle', 'MotionProps', 'PanInfo', 'Point']),
  ...at('motion-drag', ['useDragControls', 'DragControls']),
  ...at('motion-layout', ['LayoutGroup']),
  ['BoundingBox', { helper: 'motion-types', name: 'DragBounds' }],
  ['ValueAnimationTransition', { helper: 'motion-types', name: 'ValueTransition' }],
  ['useReducedMotion', { from: 'react-native-reanimated' }],
]);

/** What `motion` and the elements are written with; the elements pass and this one write them anew. */
const FACTORIES: ReadonlySet<string> = new Set(['motion', 'm', 'Reorder']);

const importedAs = (s: t.ImportSpecifier): string => (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value);

/** The local names of what a file imports from Motion, with the name each has there. */
export function motionImports(ast: t.File): Map<string, string> {
  const names = new Map<string, string>();
  for (const statement of ast.program.body) {
    if (!t.isImportDeclaration(statement) || !isMotionPackage(statement.source.value)) continue;
    for (const s of statement.specifiers) names.set(s.local.name, t.isImportSpecifier(s) ? importedAs(s) : '*');
  }
  return names;
}

/** What Motion has and the output does not, said once for each name with the line of its import. */
export function reportUnknown(ctx: NativeContext): void {
  for (const statement of ctx.ast.program.body) {
    if (!t.isImportDeclaration(statement) || !isMotionPackage(statement.source.value)) continue;
    for (const s of statement.specifiers) {
      if (!t.isImportSpecifier(s)) continue;
      const name = importedAs(s);
      if (name === 'Reorder') reportParts(ctx, s.local.name);
      if (FACTORIES.has(name) || HOMES.has(name) || name === 'HTMLMotionProps' || name === 'SVGMotionProps') continue;
      ctx.report('native-motion', 'error', `${name} of ${statement.source.value} has no counterpart in the output yet, and Motion itself runs only in a browser: what uses it does not work.`, s);
    }
  }
}

/** Of Reorder there are the group and its items, as elements; anything else it has, or another use of it, is refused. */
function reportParts(ctx: NativeContext, local: string): void {
  traverse(ctx.ast, {
    'Identifier|JSXIdentifier'(path: NodePath) {
      const { node, parentPath } = path;
      if (!(t.isIdentifier(node) || t.isJSXIdentifier(node)) || node.name !== local || parentPath?.isImportSpecifier() || path.scope.getBinding(local)?.kind !== 'module') return;
      const isMember = (parentPath?.isMemberExpression() || parentPath?.isJSXMemberExpression()) && path.key === 'object';
      if (!isMember && !path.isReferenced() && !t.isJSXIdentifier(node)) return;
      const { property } = isMember ? (parentPath.node as t.MemberExpression | t.JSXMemberExpression) : { property: null };
      const part = t.isIdentifier(property) || t.isJSXIdentifier(property) ? property.name : null;
      if (isMember && parentPath.isJSXMemberExpression() && (part === 'Group' || part === 'Item')) return;
      if (parentPath?.parentPath?.isJSXClosingElement()) return;
      ctx.report('native-motion', 'error', `${part ? `Reorder.${part}` : 'Reorder'} has no counterpart here: only <Reorder.Group> and <Reorder.Item>, written as elements, are made ones of a phone.`, node);
    },
  });
}

/**
 * Motion's imports, each from the helper that does its work here. The author's local names stay, so the code that uses
 * them is not touched. `ctx.imports` maps the stand-in modules to where the helpers are.
 */
export function moveImports(ctx: NativeContext): void {
  const { program } = ctx.ast;
  program.body = program.body.flatMap((statement): t.Statement[] => {
    if (!t.isImportDeclaration(statement) || !isMotionPackage(statement.source.value)) return [statement];
    const moved = new Map<string, t.ImportSpecifier[]>();
    const left: t.ImportDeclaration['specifiers'] = [];
    for (const s of statement.specifiers) {
      const name = t.isImportSpecifier(s) ? importedAs(s) : '*';
      const home = HOMES.get(name);
      if (!home || !t.isImportSpecifier(s)) {
        // nothing uses `motion` once its elements are written, and what nothing uses is not imported
        left.push(s);
        continue;
      }
      const source = home.from ?? `morph:${home.helper}`;
      if (home.helper) ctx.imports.set(source, ctx.helperPath(home.helper));
      const specifier = t.importSpecifier(t.identifier(s.local.name), t.identifier(home.name ?? name));
      if (s.importKind === 'type' || statement.importKind === 'type') specifier.importKind = 'type';
      moved.set(source, [...(moved.get(source) ?? []), specifier]);
    }
    const made = [...moved].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([source, specifiers]) => {
      const declaration = t.importDeclaration(specifiers, t.stringLiteral(source));
      if (specifiers.every((s) => s.importKind === 'type')) {
        for (const s of specifiers) s.importKind = null;
        declaration.importKind = 'type';
      }
      return declaration;
    });
    statement.specifiers = left;
    return left.length ? [...made, statement] : made;
  });
}
