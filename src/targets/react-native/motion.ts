import * as t from '@babel/types';
import type { NodePath } from '@babel/traverse';
import type { Diagnostic } from '../../types.js';
import type { ModuleIR } from '../../ir/model.js';
import { traverse } from '../../analyzer/parse.js';
import { unwrap } from '../../ir/lower.js';

interface MotionState {
  rn: Set<string>;
  diag: (code: string, severity: Diagnostic['severity'], message: string, node?: t.Node | null) => void;
}

/** Framer keys Reanimated animates, and how each lands in a style. */
const KEYS: Record<string, { style: 'opacity' | 'backgroundColor' | 'width' | 'height' | 'borderRadius' | 'transform'; transform?: string; rest: number | null }> = {
  opacity: { style: 'opacity', rest: 1 },
  backgroundColor: { style: 'backgroundColor', rest: null },
  width: { style: 'width', rest: null },
  height: { style: 'height', rest: null },
  borderRadius: { style: 'borderRadius', rest: 0 },
  x: { style: 'transform', transform: 'translateX', rest: 0 },
  y: { style: 'transform', transform: 'translateY', rest: 0 },
  scale: { style: 'transform', transform: 'scale', rest: 1 },
  scaleX: { style: 'transform', transform: 'scaleX', rest: 1 },
  scaleY: { style: 'transform', transform: 'scaleY', rest: 1 },
  rotate: { style: 'transform', transform: 'rotate', rest: 0 },
};
const PHYSICAL = new Set(['x', 'y', 'scale', 'scaleX', 'scaleY', 'rotate']);
const HOST: Record<string, string> = { div: 'Animated.View', span: 'Animated.Text', p: 'Animated.Text', img: 'Animated.Image', button: 'AnimatedPressable', li: 'Animated.View', section: 'Animated.View', a: 'AnimatedPressable' };

function objectEntries(e: t.Expression | undefined): Map<string, t.Expression> | null {
  if (!e) return null;
  const obj = unwrap(e);
  if (!t.isObjectExpression(obj)) return null;
  const out = new Map<string, t.Expression>();
  for (const p of obj.properties) {
    if (!t.isObjectProperty(p) || p.computed || !t.isExpression(p.value)) return null;
    const key = t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null;
    if (!key) return null;
    out.set(key, p.value);
  }
  return out;
}

function num(e: t.Expression | undefined): number | null {
  if (!e) return null;
  if (t.isNumericLiteral(e)) return e.value;
  if (t.isUnaryExpression(e) && e.operator === '-' && t.isNumericLiteral(e.argument)) return -e.argument.value;
  return null;
}

/** `withSpring(v, {...})` / `withTiming(v, {...})` for one key, following Framer's defaults (springs for transforms). */
function animation(key: string, value: t.Expression, transition: Map<string, t.Expression> | null, used: Set<string>): t.Expression {
  const type = transition?.get('type');
  const typeName = t.isStringLiteral(type) ? type.value : null;
  const duration = num(transition?.get('duration'));
  const delay = num(transition?.get('delay'));
  let anim: t.Expression;
  const spring = typeName === 'spring' || (typeName === null && duration === null && PHYSICAL.has(key));
  if (spring) {
    used.add('withSpring');
    const config: t.ObjectProperty[] = [];
    for (const k of ['stiffness', 'damping', 'mass', 'velocity']) {
      const v = transition?.get(k);
      if (v) config.push(t.objectProperty(t.identifier(k), v));
    }
    if (!config.length && typeName === null) config.push(t.objectProperty(t.identifier('stiffness'), t.numericLiteral(500)), t.objectProperty(t.identifier('damping'), t.numericLiteral(25)));
    anim = t.callExpression(t.identifier('withSpring'), config.length ? [value, t.objectExpression(config)] : [value]);
  } else {
    used.add('withTiming');
    anim = t.callExpression(t.identifier('withTiming'), [value, t.objectExpression([t.objectProperty(t.identifier('duration'), t.numericLiteral(Math.round((duration ?? 0.3) * 1000)))])]);
  }
  if (delay) {
    used.add('withDelay');
    anim = t.callExpression(t.identifier('withDelay'), [t.numericLiteral(Math.round(delay * 1000)), anim]);
  }
  return anim;
}

function rotateValue(key: string, read: t.Expression): t.Expression {
  // Framer rotate is degrees as a number; Reanimated's rotate takes a 'deg' string
  return key === 'rotate' ? t.templateLiteral([t.templateElement({ raw: '', cooked: '' }), t.templateElement({ raw: 'deg', cooked: 'deg' }, true)], [read]) : read;
}

/** Motion elements → Reanimated: shared values, an animated style, effects for `animate`, press and hover handlers. */
export function transformMotion(ast: t.File, mod: ModuleIR, st: MotionState): void {
  if (!mod.motionNames.size) return;
  const used = new Set<string>();
  let needsPressable = false;
  let count = 0;
  traverse(ast, {
    JSXElement(path) {
      const opening = path.node.openingElement;
      if (!t.isJSXMemberExpression(opening.name) || !t.isJSXIdentifier(opening.name.object) || !mod.motionNames.has(opening.name.object.name)) return;
      const tag = opening.name.property.name;
      const host = HOST[tag] ?? (/^[a-z]/.test(tag) ? 'Animated.View' : null);
      const component = componentBody(path);
      const props = new Map<string, t.Expression | null>();
      const rest: (t.JSXAttribute | t.JSXSpreadAttribute)[] = [];
      for (const a of opening.attributes) {
        if (t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) && /^(initial|animate|exit|transition|variants|whileHover|whileTap|whileFocus|whileInView|whileDrag|drag|layout|layoutId|custom|onAnimationComplete|onHoverStart|onHoverEnd|onTap|onTapStart|viewport)$/.test(a.name.name)) {
          props.set(a.name.name, a.value && t.isJSXExpressionContainer(a.value) && t.isExpression(a.value.expression) ? a.value.expression : a.value && t.isStringLiteral(a.value) ? a.value : null);
        } else rest.push(a);
      }
      const name = (n: string): t.JSXIdentifier | t.JSXMemberExpression => (n.includes('.') ? t.jsxMemberExpression(t.jsxIdentifier(n.split('.')[0] ?? n), t.jsxIdentifier(n.split('.')[1] ?? '')) : t.jsxIdentifier(n));
      if (!host || !component) {
        st.diag('rn-motion', 'error', !host ? `motion.${tag} has no Reanimated host component.` : 'A motion element inside a callback or nested function: Reanimated hooks must run at the top of the component.', path.node);
        if (host) {
          opening.name = name(host);
          if (path.node.closingElement) path.node.closingElement.name = name(host);
        }
        opening.attributes = rest;
        st.rn.add('Animated');
        return;
      }
      for (const k of ['variants', 'layout', 'layoutId', 'drag', 'whileDrag', 'whileFocus', 'whileInView', 'custom']) {
        if (props.has(k)) st.diag('rn-motion', 'warning', `Framer ${k} is not converted to Reanimated.`, path.node);
      }
      const initial = objectEntries(props.get('initial') ?? undefined);
      const animate = objectEntries(props.get('animate') ?? undefined);
      const whileTap = objectEntries(props.get('whileTap') ?? undefined);
      const whileHover = objectEntries(props.get('whileHover') ?? undefined);
      const transition = objectEntries(props.get('transition') ?? undefined);
      for (const [label, value] of [['animate', props.get('animate')], ['initial', props.get('initial')], ['whileTap', props.get('whileTap')], ['whileHover', props.get('whileHover')]] as const) {
        if (value && !objectEntries(value) && !t.isBooleanLiteral(value)) st.diag('rn-motion', 'warning', `Framer ${label} given as a variant label or variable is not converted.`, path.node);
      }
      const keys = new Set([...(initial?.keys() ?? []), ...(animate?.keys() ?? []), ...(whileTap?.keys() ?? []), ...(whileHover?.keys() ?? [])]);
      count++;
      const prefix = `motion${count}`;
      const statements: t.Statement[] = [];
      const sv = new Map<string, string>();
      for (const key of keys) {
        const spec = KEYS[key];
        if (!spec) {
          st.diag('rn-motion', 'warning', `Animating "${key}" is not converted to Reanimated.`, path.node);
          continue;
        }
        const id = `${prefix}${key.charAt(0).toUpperCase()}${key.slice(1)}`;
        sv.set(key, id);
        const start = initial?.get(key) ?? animate?.get(key) ?? (spec.rest !== null ? t.numericLiteral(spec.rest) : t.identifier('undefined'));
        used.add('useSharedValue');
        statements.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(id), t.callExpression(t.identifier('useSharedValue'), [t.cloneNode(start, true)]))]));
      }
      if (!sv.size) {
        opening.name = name(host);
        if (path.node.closingElement) path.node.closingElement.name = name(host);
        opening.attributes = rest;
        st.rn.add('Animated');
        return;
      }
      const assign = (values: Map<string, t.Expression> | null, fallbackRest: boolean): t.Statement[] => {
        const out: t.Statement[] = [];
        for (const [key, id] of sv) {
          let value = values?.get(key);
          if (!value && fallbackRest) {
            const spec = KEYS[key];
            value = animate?.get(key) ?? (spec && spec.rest !== null ? t.numericLiteral(spec.rest) : undefined);
          }
          if (!value) continue;
          out.push(t.expressionStatement(t.assignmentExpression('=', t.memberExpression(t.identifier(id), t.identifier('value')), animation(key, t.cloneNode(value, true), transition, used))));
        }
        return out;
      };
      if (animate && props.get('initial') !== undefined) {
        const deps = new Set<string>();
        for (const v of animate.values()) t.traverseFast(v, (n) => {
          if (t.isIdentifier(n)) deps.add(n.name);
        });
        statements.push(t.expressionStatement(t.callExpression(t.identifier('useEffect'), [t.arrowFunctionExpression([], t.blockStatement(assign(animate, false))), t.arrayExpression([...deps].filter((d) => !/^(Math|Number|undefined)$/.test(d)).map((d) => t.identifier(d)))])));
        ensureReactImport(ast, 'useEffect');
      }
      // the animated style: plain keys and one transform array
      const styleProps: t.ObjectProperty[] = [];
      const transforms: t.ObjectExpression[] = [];
      for (const [key, id] of sv) {
        const spec = KEYS[key];
        if (!spec) continue;
        const read = t.memberExpression(t.identifier(id), t.identifier('value'));
        if (spec.style === 'transform') transforms.push(t.objectExpression([t.objectProperty(t.identifier(spec.transform ?? key), rotateValue(key, read))]));
        else styleProps.push(t.objectProperty(t.identifier(spec.style), read));
      }
      if (transforms.length) styleProps.push(t.objectProperty(t.identifier('transform'), t.arrayExpression(transforms)));
      const styleId = `${prefix}Style`;
      used.add('useAnimatedStyle');
      statements.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(styleId), t.callExpression(t.identifier('useAnimatedStyle'), [t.arrowFunctionExpression([], t.objectExpression(styleProps))]))]));
      component.unshiftContainer('body', statements);

      let hostName = host;
      const handlers: t.JSXAttribute[] = [];
      const compose = (event: string, stmts: t.Statement[]): void => {
        const existing = rest.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) && a.name.name === event);
        const prior = existing && t.isJSXExpressionContainer(existing.value) && t.isExpression(existing.value.expression) ? existing.value.expression : null;
        const body = [...stmts, ...(prior ? [t.expressionStatement(t.optionalCallExpression(t.parenthesizedExpression(prior), [], true))] : [])];
        const value = t.jsxExpressionContainer(t.arrowFunctionExpression([], t.blockStatement(body)));
        if (existing) existing.value = value;
        else handlers.push(t.jsxAttribute(t.jsxIdentifier(event), value));
      };
      if (whileTap) {
        if (hostName === 'Animated.View') hostName = 'AnimatedPressable';
        compose('onPressIn', assign(whileTap, false));
        compose('onPressOut', assign(new Map([...whileTap.keys()].map((k) => [k, animate?.get(k) ?? initialRest(k)] as [string, t.Expression]).filter(([, v]) => !!v)), true));
      }
      if (whileHover) {
        if (hostName === 'Animated.View') hostName = 'AnimatedPressable';
        compose('onHoverIn', assign(whileHover, false));
        compose('onHoverOut', assign(new Map([...whileHover.keys()].map((k) => [k, animate?.get(k) ?? initialRest(k)] as [string, t.Expression]).filter(([, v]) => !!v)), true));
        st.diag('rn-hover', 'warning', 'whileHover becomes onHoverIn/onHoverOut, which only fire with a pointer (web, iPad, desktop).', path.node);
      }
      if (props.has('exit')) {
        const exit = objectEntries(props.get('exit') ?? undefined);
        if (exit && [...exit.keys()].every((k) => k === 'opacity')) {
          used.add('FadeOut');
          const ms = Math.round((num(transition?.get('duration')) ?? 0.3) * 1000);
          handlers.push(t.jsxAttribute(t.jsxIdentifier('exiting'), t.jsxExpressionContainer(t.callExpression(t.memberExpression(t.identifier('FadeOut'), t.identifier('duration')), [t.numericLiteral(ms)]))));
        } else st.diag('rn-motion', 'warning', 'Framer exit (other than a fade) is not converted; use a Reanimated exiting animation.', path.node);
      }
      if (hostName === 'AnimatedPressable') needsPressable = true;
      const styleAttr = rest.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'style' }));
      if (styleAttr && t.isJSXExpressionContainer(styleAttr.value) && t.isExpression(styleAttr.value.expression)) {
        styleAttr.value = t.jsxExpressionContainer(t.arrayExpression([styleAttr.value.expression, t.identifier(styleId)]));
      } else rest.push(t.jsxAttribute(t.jsxIdentifier('style'), t.jsxExpressionContainer(t.identifier(styleId))));
      opening.attributes = [...rest, ...handlers];
      opening.name = name(hostName);
      if (path.node.closingElement) path.node.closingElement.name = name(hostName);
      st.rn.add('Animated');
    },
  });
  if (!count) return;
  const program = ast.program;
  const specs: (t.ImportDefaultSpecifier | t.ImportSpecifier)[] = [t.importDefaultSpecifier(t.identifier('Animated'))];
  for (const n of [...used].sort()) specs.push(t.importSpecifier(t.identifier(n), t.identifier(n)));
  const decl = t.importDeclaration(specs, t.stringLiteral('react-native-reanimated'));
  const firstNonImport = program.body.findIndex((s) => !t.isImportDeclaration(s));
  const at = firstNonImport === -1 ? program.body.length : firstNonImport;
  const extra: t.Statement[] = [decl];
  if (needsPressable) {
    st.rn.add('Pressable');
    extra.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier('AnimatedPressable'), t.callExpression(t.memberExpression(t.identifier('Animated'), t.identifier('createAnimatedComponent')), [t.identifier('Pressable')]))]));
  }
  program.body.splice(at, 0, ...extra);
}

function initialRest(key: string): t.Expression {
  const spec = KEYS[key];
  return spec && spec.rest !== null ? t.numericLiteral(spec.rest) : t.identifier('undefined');
}

/** The block of the top-level component function a JSX element renders from directly (not inside a callback). */
function componentBody(path: NodePath<t.JSXElement>): NodePath<t.BlockStatement> | null {
  const fn = path.getFunctionParent();
  if (!fn) return null;
  const parent = fn.parentPath;
  const topLevel = parent?.isProgram() || parent?.parentPath?.isProgram() || (parent?.isVariableDeclarator() && parent.parentPath?.parentPath?.isProgram()) || (parent?.isVariableDeclarator() && parent.parentPath?.parentPath?.parentPath?.isProgram()) || (parent?.isCallExpression() && /forwardRef|memo/.test(t.isIdentifier(parent.node.callee) ? parent.node.callee.name : t.isMemberExpression(parent.node.callee) && t.isIdentifier(parent.node.callee.property) ? parent.node.callee.property.name : ''));
  if (!topLevel) return null;
  const body = fn.get('body');
  if (Array.isArray(body) || !body.isBlockStatement()) return null;
  return body as NodePath<t.BlockStatement>;
}

function ensureReactImport(ast: t.File, name: string): void {
  for (const stmt of ast.program.body) {
    if (t.isImportDeclaration(stmt) && stmt.source.value === 'react' && stmt.importKind !== 'type') {
      if (!stmt.specifiers.some((s) => t.isImportSpecifier(s) && s.local.name === name)) stmt.specifiers.push(t.importSpecifier(t.identifier(name), t.identifier(name)));
      return;
    }
  }
  ast.program.body.unshift(t.importDeclaration([t.importSpecifier(t.identifier(name), t.identifier(name))], t.stringLiteral('react')));
}
