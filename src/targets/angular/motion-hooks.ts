import * as t from '@babel/types';

/**
 * Framer Motion's DOM hooks on Angular, written as Framer writes them over the framework-free `motion` package, each
 * started after render and stopped by the effect's cleanup (on destroy, and before it runs again):
 * - `useInView(ref, { root, margin, amount, once, initial })`: a signal (what the template reads) set by `inView`, as
 *   Framer sets its state: true on enter, false on leave unless `once`;
 * - `useScroll({ target, container, offset, axis })`: the scroll values it returns (`scrollYProgress`, …) are
 *   `motionValue`s set from `scroll`'s info, as Framer sets them; no signal wraps them.
 * - `useVelocity(value)`: a `motionValue` of the value's velocity, set as Framer sets it: on each change of the value,
 *   at the frame's end, and again each frame while the velocity is not zero (the frame is cancelled on destroy);
 * - `useAnimationFrame(callback)`: the callback on every frame's update step with the time since the first frame and
 *   the frame's delta, as Framer calls it, from `frame.update(…, true)` until `cancelFrame` on destroy;
 * - `const [scope, animate] = useAnimate()`: `scope` is the query of the element given `ref={scope}`, `animate` is
 *   `createScopedAnimate` over a scope object whose `current` is that element (selectors resolve inside it), and the
 *   animations it started are stopped on destroy, as Framer stops them on unmount.
 * Options with no counterpart in these functions keep the hook refused, with the option named.
 */
export type MotionHookPlan =
  | { hook: 'useInView'; name: string; ref: t.Expression; options: Map<string, t.Expression> }
  | { hook: 'useScroll'; values: Map<string, string>; options: Map<string, t.Expression> }
  | { hook: 'useVelocity'; name: string; source: t.Expression }
  | { hook: 'useAnimationFrame'; callback: t.Expression }
  /** `holder`: the member that is the animations' scope, named when the members are declared */
  | { hook: 'useAnimate'; scope: string | null; animate: string | null; holder?: string };

const SCROLL_VALUES: ReadonlyMap<string, { axis: 'x' | 'y'; field: 'current' | 'progress' }> = new Map([
  ['scrollX', { axis: 'x', field: 'current' }],
  ['scrollY', { axis: 'y', field: 'current' }],
  ['scrollXProgress', { axis: 'x', field: 'progress' }],
  ['scrollYProgress', { axis: 'y', field: 'progress' }],
]);

const IN_VIEW_OPTIONS = new Set(['root', 'margin', 'amount', 'once', 'initial']);
const SCROLL_OPTIONS = new Set(['target', 'container', 'offset', 'axis']);

function bare(e: t.Expression): t.Expression {
  return t.isTSAsExpression(e) || t.isTSSatisfiesExpression(e) || t.isTSNonNullExpression(e) || t.isParenthesizedExpression(e) ? bare(e.expression) : e;
}

/** An options object written out: its members by name, or why it is not one this conversion reads. */
function optionsOf(arg: t.Node | undefined, allowed: ReadonlySet<string>, hook: string): Map<string, t.Expression> | string {
  const options = new Map<string, t.Expression>();
  if (!arg) return options;
  const obj = t.isExpression(arg) ? bare(arg) : null;
  if (!obj || !t.isObjectExpression(obj)) return `${hook} is given options that are not an object written out`;
  for (const p of obj.properties) {
    const key = t.isObjectProperty(p) && !p.computed ? (t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null) : null;
    if (!t.isObjectProperty(p) || key === null || !t.isExpression(p.value)) return `${hook} is given options with a spread or computed member`;
    if (!allowed.has(key)) return `${hook}'s option ${key} has no counterpart in motion's ${hook === 'useInView' ? 'inView' : 'scroll'}`;
    options.set(key, p.value);
  }
  return options;
}

/** The plan for a Framer hook converted here; null for another hook; a reason when this one is not converted. */
export function motionHookPlan(hook: string, call: t.CallExpression, id: t.LVal | null): MotionHookPlan | string | null {
  if (hook === 'useInView') {
    if (!id || !t.isIdentifier(id)) return 'useInView\'s value is not kept in one name';
    const ref = call.arguments[0];
    if (!ref || !t.isExpression(ref) || !t.isIdentifier(bare(ref))) return 'useInView is not given a ref by name';
    const options = optionsOf(call.arguments[1], IN_VIEW_OPTIONS, hook);
    if (typeof options === 'string') return options;
    const root = options.get('root');
    if (root && !t.isIdentifier(bare(root))) return 'useInView\'s root is not a ref by name';
    // (a first value read from the inputs would be read before Angular sets them)
    const initial = options.get('initial');
    if (initial && !t.isBooleanLiteral(bare(initial))) return 'useInView\'s initial is not written as true or false';
    return { hook, name: id.name, ref: bare(ref), options };
  }
  if (hook === 'useScroll') {
    if (!id || !t.isObjectPattern(id)) return 'useScroll\'s values are not taken out by name (`const { scrollYProgress } = useScroll()`)';
    const values = new Map<string, string>();
    for (const p of id.properties) {
      const key = t.isObjectProperty(p) && !p.computed && t.isIdentifier(p.key) ? p.key.name : null;
      if (!t.isObjectProperty(p) || !key || !SCROLL_VALUES.has(key) || !t.isIdentifier(p.value)) return 'useScroll\'s values are taken out with a rest, a default or a name it does not return';
      values.set(key, p.value.name);
    }
    const options = optionsOf(call.arguments[0], SCROLL_OPTIONS, hook);
    if (typeof options === 'string') return options;
    for (const key of ['target', 'container']) {
      const ref = options.get(key);
      if (ref && !t.isIdentifier(bare(ref))) return `useScroll's ${key} is not a ref by name`;
    }
    return { hook, values, options };
  }
  if (hook === 'useVelocity') {
    if (!id || !t.isIdentifier(id)) return 'useVelocity\'s value is not kept in one name';
    const source = call.arguments[0];
    if (!source || !t.isExpression(source) || !t.isIdentifier(bare(source)) || call.arguments.length > 1) return 'useVelocity is not given one motion value by name';
    return { hook, name: id.name, source: bare(source) };
  }
  if (hook === 'useAnimationFrame') {
    // (Framer's hook returns nothing)
    if (id) return 'useAnimationFrame returns nothing to keep';
    const callback = call.arguments[0];
    if (!callback || !t.isExpression(callback) || call.arguments.length > 1) return 'useAnimationFrame is not given one callback';
    return { hook, callback };
  }
  if (hook === 'useAnimate') {
    if (call.arguments.length) return 'useAnimate is given arguments, which Framer\'s takes none of';
    if (!id || !t.isArrayPattern(id) || id.elements.length > 2 || id.elements.some((e) => e !== null && !t.isIdentifier(e))) return 'useAnimate\'s scope and animate are not taken out by name (`const [scope, animate] = useAnimate()`)';
    const [scope, animate] = id.elements;
    return { hook, scope: t.isIdentifier(scope) ? scope.name : null, animate: t.isIdentifier(animate) ? animate.name : null };
  }
  return null;
}

/** What the statements read and write in the class: React code as class code, a member, an import. */
export interface HookScope {
  /** a React expression (`ref.current`, a prop) as class code */
  rewrite(e: t.Expression): t.Expression;
  /** `this.name` */
  member(name: string): t.Expression;
  /** the local name of an @angular/core export */
  api(name: string): string;
  /** imports a `motion` function, by name */
  motion(name: string): void;
  /** imports a `motion` type, by name */
  motionType(name: string): void;
  /** a member name of the class not taken yet, reserved */
  alloc(base: string): string;
}

/**
 * A member a plan declares: the value it starts with; `signal`: read as a signal; `query`: an element query the
 * template names (`#name`); `type`: written on the member.
 */
export interface HookMember {
  name: string;
  value: t.Expression;
  signal: boolean;
  query?: boolean;
  type?: t.TSType;
}

/** The element a ref holds, or undefined (`ref.current ?? undefined`), as class code. */
function element(ref: t.Expression, scope: HookScope): t.Expression {
  const read = scope.rewrite(t.memberExpression(ref, t.identifier('current')));
  // (a query read `el()?.nativeElement ?? null` gives undefined in place of its null)
  if (t.isLogicalExpression(read, { operator: '??' }) && t.isNullLiteral(read.right)) return t.logicalExpression('??', read.left, t.identifier('undefined'));
  return t.logicalExpression('??', read, t.identifier('undefined'));
}

/** `afterRenderEffect((onCleanup) => { … onCleanup(stop) })`. */
function effectWith(statements: t.Statement[], scope: HookScope): t.Statement {
  return t.expressionStatement(t.callExpression(t.identifier(scope.api('afterRenderEffect')), [t.arrowFunctionExpression([t.identifier('onCleanup')], t.blockStatement(statements))]));
}

/** The member a plan declares: the value it starts with. */
export function hookMembers(plan: MotionHookPlan, scope: HookScope): HookMember[] {
  if (plan.hook === 'useInView') {
    const initial = plan.options.get('initial');
    return [{ name: plan.name, value: t.callExpression(t.identifier(scope.api('signal')), [initial ? scope.rewrite(initial) : t.booleanLiteral(false)]), signal: true }];
  }
  if (plan.hook === 'useAnimationFrame') return [];
  if (plan.hook === 'useAnimate') {
    // Framer: `const scope = { current: null, animations: [] }; const animate = createScopedAnimate({ scope })`
    scope.motion('createScopedAnimate');
    scope.motionType('AnimationPlaybackControls');
    const holder = scope.alloc(plan.scope ? `${plan.scope}Animations` : 'animationScope');
    plan.holder = holder;
    const members: HookMember[] = [];
    if (plan.scope) {
      const query = t.callExpression(t.identifier(scope.api('viewChild')), [t.stringLiteral(plan.scope)]);
      query.typeParameters = t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier(scope.api('ElementRef')), t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier('HTMLElement'))]))]);
      members.push({ name: plan.scope, value: query, signal: false, query: true });
    }
    const type = t.tsTypeLiteral([
      t.tsPropertySignature(t.identifier('current'), t.tsTypeAnnotation(t.tsUnionType([t.tsTypeReference(t.identifier('HTMLElement')), t.tsUndefinedKeyword()]))),
      t.tsPropertySignature(t.identifier('animations'), t.tsTypeAnnotation(t.tsArrayType(t.tsTypeReference(t.identifier('AnimationPlaybackControls'))))),
    ]);
    const value = t.objectExpression([t.objectProperty(t.identifier('current'), t.identifier('undefined')), t.objectProperty(t.identifier('animations'), t.arrayExpression([]))]);
    members.push({ name: holder, value, signal: false, type });
    if (plan.animate) members.push({ name: plan.animate, value: t.callExpression(t.identifier('createScopedAnimate'), [t.objectExpression([t.objectProperty(t.identifier('scope'), scope.member(holder))])]), signal: false });
    return members;
  }
  scope.motion('motionValue');
  // Framer: `useMotionValue(value.getVelocity())`
  if (plan.hook === 'useVelocity') return [{ name: plan.name, value: t.callExpression(t.identifier('motionValue'), [t.callExpression(t.memberExpression(scope.rewrite(plan.source), t.identifier('getVelocity')), [])]), signal: false }];
  return [...plan.values.values()].map((name) => ({ name, value: t.callExpression(t.identifier('motionValue'), [t.numericLiteral(0)]), signal: false }));
}

/** The constructor statements that start what a plan watches. */
export function hookEffects(plan: MotionHookPlan, scope: HookScope): t.Statement[] {
  if (plan.hook === 'useAnimate') return animateEffects(plan, scope);
  return [hookEffect(plan, scope)];
}

/**
 * useAnimate: the scope's element set after each render (`current`), the animations stopped on destroy (Framer's
 * unmount effect: `scope.animations.forEach((animation) => animation.stop())`).
 */
function animateEffects(plan: Extract<MotionHookPlan, { hook: 'useAnimate' }>, scope: HookScope): t.Statement[] {
  const holder = scope.member(plan.holder ?? 'animationScope');
  const out: t.Statement[] = [];
  if (plan.scope) {
    const element = t.optionalMemberExpression(t.callExpression(scope.member(plan.scope), []), t.identifier('nativeElement'), false, true);
    const setCurrent = t.assignmentExpression('=', t.memberExpression(holder, t.identifier('current')), element);
    out.push(t.expressionStatement(t.callExpression(t.identifier(scope.api('afterRenderEffect')), [t.arrowFunctionExpression([], t.blockStatement([t.expressionStatement(setCurrent)]))])));
  }
  const animation = t.identifier('animation');
  const stopAll = t.blockStatement([
    t.forOfStatement(t.variableDeclaration('const', [t.variableDeclarator(animation)]), t.memberExpression(t.cloneNode(holder, true), t.identifier('animations')), t.expressionStatement(t.callExpression(t.memberExpression(animation, t.identifier('stop')), []))),
    t.expressionStatement(t.assignmentExpression('=', t.memberExpression(t.memberExpression(t.cloneNode(holder, true), t.identifier('animations')), t.identifier('length')), t.numericLiteral(0))),
  ]);
  const destroyRef = t.callExpression(t.identifier(scope.api('inject')), [t.identifier(scope.api('DestroyRef'))]);
  out.push(t.expressionStatement(t.callExpression(t.memberExpression(destroyRef, t.identifier('onDestroy')), [t.arrowFunctionExpression([], stopAll)])));
  return out;
}

function hookEffect(plan: Exclude<MotionHookPlan, { hook: 'useAnimate' }>, scope: HookScope): t.Statement {
  if (plan.hook === 'useInView') {
    scope.motion('inView');
    const set = (value: boolean): t.Expression => t.callExpression(t.memberExpression(scope.member(plan.name), t.identifier('set')), [t.booleanLiteral(value)]);
    const once = plan.options.get('once');
    const leave = t.arrowFunctionExpression([], set(false));
    // Framer: `setInView(true); return once ? undefined : () => setInView(false)`
    const after: t.Statement[] =
      once && t.isBooleanLiteral(bare(once), { value: true }) ? [] : [t.returnStatement(once && !t.isBooleanLiteral(bare(once), { value: false }) ? t.conditionalExpression(scope.rewrite(once), t.identifier('undefined'), leave) : leave)];
    const enter = t.arrowFunctionExpression([], t.blockStatement([t.expressionStatement(set(true)), ...after]));
    const options: t.ObjectProperty[] = [];
    const root = plan.options.get('root');
    if (root) options.push(t.objectProperty(t.identifier('root'), element(bare(root), scope)));
    for (const key of ['margin', 'amount']) {
      const value = plan.options.get(key);
      if (value) options.push(t.objectProperty(t.identifier(key), scope.rewrite(value)));
    }
    const target = t.identifier('element');
    const watch = t.callExpression(t.identifier('inView'), [target, enter, ...(options.length ? [t.objectExpression(options)] : [])]);
    return effectWith(
      [
        t.variableDeclaration('const', [t.variableDeclarator(target, scope.rewrite(t.memberExpression(plan.ref, t.identifier('current'))))]),
        t.ifStatement(t.unaryExpression('!', target), t.returnStatement()),
        t.expressionStatement(t.callExpression(t.identifier('onCleanup'), [watch])),
      ],
      scope,
    );
  }
  if (plan.hook === 'useVelocity') return velocityEffect(plan.name, plan.source, scope);
  if (plan.hook === 'useAnimationFrame') return frameEffect(plan.callback, scope);
  scope.motion('scroll');
  // Framer: `scroll((_progress, { x, y }) => { scrollX.set(x.current); … })`, the values the component takes out
  const axes = [...new Set([...plan.values.keys()].map((k) => SCROLL_VALUES.get(k)?.axis ?? 'y'))].sort();
  const info = t.objectPattern(axes.map((a) => t.objectProperty(t.identifier(a), t.identifier(a), false, true)));
  const sets = [...plan.values].map(([key, name]) => {
    const how = SCROLL_VALUES.get(key);
    return t.expressionStatement(t.callExpression(t.memberExpression(scope.member(name), t.identifier('set')), [t.memberExpression(t.identifier(how?.axis ?? 'y'), t.identifier(how?.field ?? 'progress'))]));
  });
  const options: t.ObjectProperty[] = [];
  for (const key of ['target', 'container']) {
    const ref = plan.options.get(key);
    if (ref) options.push(t.objectProperty(t.identifier(key), element(bare(ref), scope)));
  }
  for (const key of ['offset', 'axis']) {
    const value = plan.options.get(key);
    if (value) options.push(t.objectProperty(t.identifier(key), scope.rewrite(value)));
  }
  const onScroll = t.arrowFunctionExpression([t.identifier('_progress'), info], t.blockStatement(sets));
  return effectWith([t.expressionStatement(t.callExpression(t.identifier('onCleanup'), [t.callExpression(t.identifier('scroll'), [onScroll, ...(options.length ? [t.objectExpression(options)] : [])])]))], scope);
}

/** A local name the given code does not read (the effect's own locals must not hide a name the code means). */
function fresh(base: string, code: t.Node[]): string {
  const taken = new Set<string>();
  for (const node of code) t.traverseFast(node, (x) => void (t.isIdentifier(x) && taken.add(x.name)));
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}${i}`;
  return name;
}

const call = (callee: t.Expression, args: t.Expression[]): t.Expression => t.callExpression(callee, args);
const frameUpdate = (args: t.Expression[]): t.Expression => call(t.memberExpression(t.identifier('frame'), t.identifier('update')), args);

/**
 * Framer's useVelocity: `const update = () => { const latest = value.getVelocity(); velocity.set(latest); if (latest)
 * frame.update(update) }`, scheduled at the end of the frame on every change of the value.
 */
function velocityEffect(name: string, source: t.Expression, scope: HookScope): t.Statement {
  scope.motion('frame');
  scope.motion('cancelFrame');
  const value = scope.rewrite(source);
  const velocity = scope.member(name);
  const update = t.identifier(fresh('update', [value]));
  const latest = t.identifier(fresh('latest', [value]));
  const stop = t.identifier(fresh('stop', [value]));
  const body = t.blockStatement([
    t.variableDeclaration('const', [t.variableDeclarator(latest, call(t.memberExpression(t.cloneNode(value, true), t.identifier('getVelocity')), []))]),
    t.expressionStatement(call(t.memberExpression(velocity, t.identifier('set')), [latest])),
    t.ifStatement(latest, t.expressionStatement(frameUpdate([update]))),
  ]);
  const onChange = t.arrowFunctionExpression([], t.blockStatement([t.expressionStatement(frameUpdate([update, t.booleanLiteral(false), t.booleanLiteral(true)]))]));
  return effectWith(
    [
      t.variableDeclaration('const', [t.variableDeclarator(update, Object.assign(t.arrowFunctionExpression([], body), { returnType: t.tsTypeAnnotation(t.tsVoidKeyword()) }))]),
      t.variableDeclaration('const', [t.variableDeclarator(stop, call(t.memberExpression(t.cloneNode(value, true), t.identifier('on')), [t.stringLiteral('change'), onChange]))]),
      t.expressionStatement(
        call(t.identifier('onCleanup'), [t.arrowFunctionExpression([], t.blockStatement([t.expressionStatement(call(stop, [])), t.expressionStatement(call(t.identifier('cancelFrame'), [update]))]))]),
      ),
    ],
    scope,
  );
}

/**
 * Framer's useAnimationFrame: the callback on each frame's update step, given the time since the first frame and the
 * frame's delta (`frame.update(provideTimeSinceStart, true)`, `cancelFrame` on cleanup).
 */
function frameEffect(callback: t.Expression, scope: HookScope): t.Statement {
  scope.motion('frame');
  scope.motion('cancelFrame');
  scope.motionType('FrameData');
  let fn = scope.rewrite(callback);
  // Framer types the parameters (time, delta) as numbers: written out where the source leaves them to inference
  if (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) {
    fn = t.cloneNode(fn, true);
    for (const p of fn.params) if (t.isIdentifier(p) && !p.typeAnnotation) p.typeAnnotation = t.tsTypeAnnotation(t.tsNumberKeyword());
  }
  const named = t.identifier(fresh('callback', [fn]));
  const start = t.identifier(fresh('start', [fn]));
  const tick = t.identifier(fresh('tick', [fn]));
  const data = t.objectPattern([t.objectProperty(t.identifier('timestamp'), t.identifier('timestamp'), false, true), t.objectProperty(t.identifier('delta'), t.identifier('delta'), false, true)]);
  data.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(t.identifier('FrameData')));
  const tickBody = t.blockStatement([
    t.ifStatement(t.unaryExpression('!', start), t.expressionStatement(t.assignmentExpression('=', start, t.identifier('timestamp')))),
    t.expressionStatement(call(named, [t.binaryExpression('-', t.identifier('timestamp'), start), t.identifier('delta')])),
  ]);
  return effectWith(
    [
      t.variableDeclaration('const', [t.variableDeclarator(named, fn)]),
      t.variableDeclaration('let', [t.variableDeclarator(start, t.numericLiteral(0))]),
      t.variableDeclaration('const', [t.variableDeclarator(tick, Object.assign(t.arrowFunctionExpression([data], tickBody), { returnType: t.tsTypeAnnotation(t.tsVoidKeyword()) }))]),
      t.expressionStatement(frameUpdate([tick, t.booleanLiteral(true)])),
      t.expressionStatement(call(t.identifier('onCleanup'), [t.arrowFunctionExpression([], call(t.identifier('cancelFrame'), [tick]))])),
    ],
    scope,
  );
}
