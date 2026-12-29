import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { generate, traverse } from '../../../analyzer/parse.js';
import { passOn } from '../elements/file.js';
import { markupAt } from './markup.js';
import { SWIPER_SHEET } from './swiper-sheet.js';

/**
 * Swiper builds boxes around the slides while it runs, and gives them the classes a page styles: `.swiper-wrapper`, the
 * bullets, `swiper-slide-active`. Here those boxes are written into the source before anything else reads it, so that
 * whatever is said of them, in a sheet, a class or a selector in a class, is found and styled like any other element. The
 * components of native-runtime/lib-swiper stand around them and move them.
 */

type Child = t.JSXElement['children'][number];
type Attribute = t.JSXOpeningElement['attributes'][number];

/** What is to be said of an element, once there is someone to say it to. */
export interface Note {
  severity: 'info' | 'warning' | 'error';
  message: string;
  at: t.Node;
}

export interface Placed {
  /** the rules of Swiper's own style that the boxes need, when there are any */
  rules: string | null;
  notes: Note[];
}

/** What is written on the box of a Swiper and not told to Swiper. */
const OF_BOX = /^(?:className|class|style|id|dir|role|title|tabIndex|hidden|(?:aria|data)-.*|on(?:Mouse|Pointer|Key|Focus|Blur|Wheel|ContextMenu|Drag).*)$/;
/** What is told to the slide, and not written on its box. */
const OF_SLIDE = /^(?:key|zoom|lazy|virtualIndex|data-swiper-autoplay)$/;

/** Options a phone has nothing for. */
const NOWHERE: readonly { option: RegExp; severity: Note['severity']; why: string }[] = [
  { option: /^(?:keyboard|mousewheel)$/, severity: 'info', why: 'a phone has no such device' },
  { option: /^(?:hashNavigation|history)$/, severity: 'warning', why: 'an app has no address that says which slide is shown' },
  { option: /^zoom$/, severity: 'warning', why: 'slides are not made larger here' },
  { option: /^grid$/, severity: 'warning', why: 'the slides stand in one row here' },
];
/** The same in the object of an option. */
const NOWHERE_IN: readonly { option: RegExp; name: string; severity: Note['severity']; why: string }[] = [
  { option: /^pagination$/, name: 'dynamicBullets', severity: 'warning', why: 'all the dots are shown, each as large as the others' },
  { option: /^pagination$/, name: 'renderCustom', severity: 'warning', why: 'what it writes is HTML for a page' },
  { option: /^pagination$/, name: 'renderProgressbar', severity: 'warning', why: 'what it writes is HTML for a page' },
  { option: /^pagination$/, name: 'renderFraction', severity: 'warning', why: 'what it writes is HTML for a page' },
  { option: /^(?:navigation|pagination)$/, name: 'hideOnClick', severity: 'warning', why: 'a touch of the slides leaves the controls where they are' },
  { option: /^scrollbar$/, name: 'hide', severity: 'warning', why: 'the bar is always shown' },
  { option: /^virtual$/, name: 'renderExternal', severity: 'warning', why: 'the slides are left out by the Swiper itself' },
  { option: /^cubeEffect$/, name: 'shadow', severity: 'info', why: 'the cube throws no shadow on the floor' },
];

const nameOf = ({ name }: t.JSXOpeningElement): string => (t.isJSXIdentifier(name) ? name.name : '');
const written = (attribute: Attribute): string => (t.isJSXAttribute(attribute) && t.isJSXIdentifier(attribute.name) ? attribute.name.name : '');
const attribute = ({ openingElement }: t.JSXElement, name: string): t.JSXAttribute | undefined => openingElement.attributes.find((a): a is t.JSXAttribute => written(a) === name);

function valueOf(attribute: t.JSXAttribute | undefined): t.Expression | null {
  if (!attribute) return null;
  if (!attribute.value) return t.booleanLiteral(true);
  if (t.isJSXExpressionContainer(attribute.value)) return t.isJSXEmptyExpression(attribute.value.expression) ? null : attribute.value.expression;
  return attribute.value;
}
const wordOf = (node: t.Node | null | undefined): string | null => (t.isStringLiteral(node) ? node.value : t.isTemplateLiteral(node) && !node.expressions.length ? (node.quasis[0]?.value.cooked ?? null) : null);

/** What an expression may come to: both sides of a condition, and what a name was given. */
function choices(node: t.Expression | null, scope: NodePath['scope'], depth = 0): t.Expression[] {
  if (!node) return [];
  if (t.isTSAsExpression(node) || t.isTSSatisfiesExpression(node) || t.isTSNonNullExpression(node) || t.isParenthesizedExpression(node)) return choices(node.expression, scope, depth);
  if (t.isConditionalExpression(node)) return [...choices(node.consequent, scope, depth), ...choices(node.alternate, scope, depth)];
  if (t.isLogicalExpression(node, { operator: '&&' })) return [t.booleanLiteral(false), ...choices(node.right, scope, depth)];
  if (t.isLogicalExpression(node)) return [...choices(node.left, scope, depth), ...choices(node.right, scope, depth)];
  if (t.isIdentifier(node) && depth < 5) {
    const binding = scope.getBinding(node.name);
    const from = binding?.constant && binding.path.isVariableDeclarator() && t.isIdentifier(binding.path.node.id) ? binding.path.node.init : null;
    if (from && !t.isCallExpression(from)) return choices(from, scope, depth + 1);
  }
  return [node];
}

const isOff = (node: t.Expression): boolean => t.isBooleanLiteral(node, { value: false }) || t.isNullLiteral(node) || t.isIdentifier(node, { name: 'undefined' });

const entryOf = (node: t.Expression, name: string): t.Expression | null => {
  const found = t.isObjectExpression(node) ? node.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && !p.computed && (t.isIdentifier(p.key, { name }) || t.isStringLiteral(p.key, { value: name }))) : undefined;
  return t.isExpression(found?.value) ? found.value : null;
};

/** `one two`, `` `one ${two}` `` and what is written already, as one value of `className`. */
function classes(words: readonly (string | { word: string; when: t.Expression } | t.Expression)[]): t.Expression {
  const quasis = [''];
  const code: t.Expression[] = [];
  const put = (text: string): void => {
    quasis[quasis.length - 1] = `${quasis[quasis.length - 1] ?? ''}${quasis.length === 1 && !quasis[0] ? '' : ' '}${text}`;
  };
  const ask = (node: t.Expression): void => {
    put('');
    code.push(node);
    quasis.push('');
  };
  for (const word of words) {
    if (typeof word === 'string') {
      if (word) put(word);
    } else if ('when' in word) ask(t.conditionalExpression(t.cloneNode(word.when), t.stringLiteral(word.word), t.stringLiteral('')));
    else if (wordOf(word) !== null) put(wordOf(word) ?? '');
    else if (t.isTemplateLiteral(word)) {
      word.quasis.forEach((quasi, i) => {
        const text = quasi.value.cooked ?? quasi.value.raw;
        if (i === 0) put(text);
        else quasis[quasis.length - 1] = `${quasis[quasis.length - 1] ?? ''}${text}`;
        const next = word.expressions[i];
        if (!t.isExpression(next)) return;
        code.push(next);
        quasis.push('');
      });
    } else ask(t.isIdentifier(word) || t.isMemberExpression(word) || t.isOptionalMemberExpression(word) ? t.logicalExpression('??', word, t.stringLiteral('')) : word);
  }
  if (!code.length) return t.stringLiteral((quasis[0] ?? '').trim());
  return t.templateLiteral(quasis.map((text, i) => t.templateElement({ raw: text.replace(/[\\`]|\$\{/g, '\\$&'), cooked: text }, i === quasis.length - 1)), code);
}

/** The classes a slide has at times, by what the slide says of itself then. */
const STATES = { 'swiper-slide-active': 'isActive', 'swiper-slide-next': 'isNext', 'swiper-slide-prev': 'isPrev', 'swiper-slide-visible': 'isVisible', 'swiper-slide-fully-visible': 'isFullyVisible', 'swiper-slide-thumb-active': 'isThumb' } as const;
const OWN_STATES = { slideActiveClass: 'isActive', slideNextClass: 'isNext', slidePrevClass: 'isPrev', slideVisibleClass: 'isVisible' } as const;

const MADE = ['SwiperFrame', 'SwiperRow', 'SwiperSlides', 'SwiperInside', 'SwiperShade', 'SwiperControl', 'SwiperDots', 'SwiperFill', 'SwiperBar', 'SwiperGrip', 'SwiperParallax'] as const;
type Made = (typeof MADE)[number];

interface Target {
  path: NodePath<t.JSXElement>;
  of: t.Expression;
}

/** Writes the boxes of Swiper into a file that has one. `names`: whether some file or sheet of the project names a class. */
export function placeSwipers(ast: t.File, names: (word: string) => boolean): Placed {
  const notes: Note[] = [];
  const local = { Swiper: '', SwiperSlide: '' };
  let from: t.ImportDeclaration | null = null;
  // the sheets of the package are in the one here
  ast.program.body = ast.program.body.filter((s) => !t.isImportDeclaration(s) || s.specifiers.length > 0 || !/^swiper\/(?:.*\/)?(?:css(?:\/[\w-]+)*|[\w.-]+\.s?css)$/.test(s.source.value));
  for (const statement of ast.program.body) {
    if (!t.isImportDeclaration(statement) || statement.source.value !== 'swiper/react') continue;
    for (const s of statement.specifiers) {
      const name = t.isImportSpecifier(s) && t.isIdentifier(s.imported) ? s.imported.name : '';
      if (name === 'Swiper' || name === 'SwiperSlide') local[name] = s.local.name;
    }
    if (statement.importKind !== 'type') from = statement;
  }
  if (!from || (!local.Swiper && !local.SwiperSlide)) return { rules: null, notes };

  const count = { made: 0 };
  const used = new Set<Made>();
  const make = (at: t.Node): ReturnType<typeof markupAt> => {
    const write = markupAt(at, count);
    return (source, pieces) => {
      for (const name of MADE) if (source.includes(`<${name}`)) used.add(name);
      const made = write(source, pieces);
      t.traverseFast(made, (n) => void (t.isJSXElement(n) && MADE.some((name) => name === nameOf(n.openingElement)) && passOn(n)));
      return made;
    };
  };
  const swipers: NodePath<t.JSXElement>[] = [];
  const slides: NodePath<t.JSXElement>[] = [];
  traverse(ast, {
    JSXElement(path) {
      const name = nameOf(path.node.openingElement);
      if (name && name === local.Swiper) swipers.push(path);
      else if (name && name === local.SwiperSlide) slides.push(path);
    },
  });
  // what stands inside another is written first, for it is taken along then
  const around = (path: NodePath): NodePath<t.JSXElement> | undefined => (path.findParent((p) => swipers.some((one) => one.node === p.node)) as NodePath<t.JSXElement> | null) ?? (swipers.length === 1 ? swipers[0] : undefined);
  const effects = new Map<t.Node, Effects>(swipers.map((path) => [path.node, effectsOf(path)]));
  const own = new Map<t.Node, readonly { word: string; state: string }[]>(swipers.map((path) => [path.node, statesOf(path)]));
  const refs = new Map<t.Node, string>();
  for (const path of swipers) turnControls(path);
  // `prevEl: prev.current` is nothing yet when it is read first: a control is known by the ref itself
  for (const [node, name] of refs) Object.assign(node, t.identifier(name));
  placeParallax();
  for (const path of slides) {
    const swiper = around(path)?.node;
    placeSlide(path, swiper ? effects.get(swiper) : undefined, (swiper && own.get(swiper)) ?? []);
  }
  for (const path of swipers) placeSwiper(path);
  for (const { node } of [...swipers, ...slides]) passOn(node);
  for (const name of used) from.specifiers.push(t.importSpecifier(t.identifier(name), t.identifier(name)));
  return { rules: SWIPER_SHEET, notes };

  /** The sides an effect lays a shade on. */
  function effectsOf(path: NodePath<t.JSXElement>): Effects {
    const found: Effects = { shades: null, isAcross: !choices(valueOf(attribute(path.node, 'direction')), path.scope).some((one) => wordOf(one) === 'vertical') };
    const kinds = choices(valueOf(attribute(path.node, 'effect')), path.scope).map(wordOf);
    if (!kinds.length || kinds.every((kind) => kind === 'slide' || kind === 'fade')) return found;
    const isOne = kinds.every((kind) => kind === 'cards' || kind === 'creative');
    const says = kinds.flatMap((kind) => (kind ? choices(valueOf(attribute(path.node, `${kind}Effect`)), path.scope) : []));
    if (says.length && says.every((one) => t.isBooleanLiteral(entryOf(one, 'slideShadows'), { value: false }))) return found;
    if (kinds.every((kind) => kind === 'creative') && says.every((one) => t.isObjectExpression(one)) && !says.some((one) => generate(one).code.includes('shadow'))) return found;
    return { ...found, shades: isOne ? 'whole' : 'sides' };
  }

  function statesOf({ node, scope }: NodePath<t.JSXElement>): { word: string; state: string }[] {
    return Object.entries(OWN_STATES).flatMap(([name, state]) => choices(valueOf(attribute(node, name)), scope).flatMap((one) => (wordOf(one) ?? '').split(/\s+/).filter(Boolean).map((word) => ({ word, state }))));
  }

  // ---- slides

  function placeSlide(path: NodePath<t.JSXElement>, effect: Effects | undefined, more: readonly { word: string; state: string }[]): void {
    const { node } = path;
    const write = make(node);
    const { attributes } = node.openingElement;
    const states = [...Object.entries(STATES).filter(([word]) => names(word)).map(([word, state]) => ({ word, state })), ...more];
    const name = free(path, 'slide');
    const tag = wordOf(valueOf(attribute(node, 'tag'))) ?? 'div';
    const own = [...classesOn(node)];
    const said = t.identifier(name);
    const inside = attributes.filter((a) => !OF_SLIDE.test(written(a)) && !/^(?:className|class|tag|slot)$/.test(written(a)));
    const children = node.children.map((child): Child => {
      const code = t.isJSXExpressionContainer(child) ? child.expression : null;
      return t.isFunction(code) ? write('<SwiperInside>{$draws}</SwiperInside>', { draws: code as t.Expression }) : child;
    });
    if (effect?.shades) {
      const [before, after] = effect.isAcross ? ['left', 'right'] : ['top', 'bottom'];
      if (effect.shades === 'whole') children.push(write('<SwiperShade side="before"><div className="swiper-slide-shadow" /></SwiperShade>'));
      else children.push(write(`<SwiperShade side="before"><div className="swiper-slide-shadow-${before}" /></SwiperShade>`), write(`<SwiperShade side="after"><div className="swiper-slide-shadow-${after}" /></SwiperShade>`));
    }
    const box = write(`<${tag} className={$classes} {...$rest}>{$children}</${tag}>`, {
      classes: classes(['swiper-slide', ...own, ...states.map(({ word, state }) => ({ word, when: t.memberExpression(said, t.identifier(state)) }))]), rest: inside, children,
    });
    node.openingElement.attributes = attributes.filter((a) => OF_SLIDE.test(written(a)));
    node.children = [states.length ? t.jsxExpressionContainer(t.arrowFunctionExpression([said], box)) : box];
    close(node);
  }

  // ---- the box

  function placeSwiper(path: NodePath<t.JSXElement>): void {
    const { node, scope } = path;
    const write = make(node);
    const { attributes } = node.openingElement;
    const direction = valueOf(attribute(node, 'direction'));
    const isVertical = choices(direction, scope).map(wordOf);
    const way = isVertical.every((one) => one === 'vertical') && direction ? ['swiper-vertical'] : isVertical.includes('vertical') && direction ? [{ word: 'swiper-vertical', when: isWord(direction, 'vertical') }, { word: 'swiper-horizontal', when: t.unaryExpression('!', isWord(direction, 'vertical')) }] : ['swiper-horizontal'];
    const tag = wordOf(valueOf(attribute(node, 'tag'))) ?? 'div';
    const inner = wordOf(valueOf(attribute(node, 'wrapperTag'))) ?? 'div';
    const spreads = attributes.filter((a): a is t.JSXSpreadAttribute => t.isJSXSpreadAttribute(a)).filter((a) => isHanded(a.argument, scope));
    const own = classesOn(node);
    const slots: Record<'before' | 'first' | 'last' | 'after', Child[]> = { before: [], first: [], last: [], after: [] };
    const inRow: Child[] = [];
    for (const child of node.children) {
      if (t.isJSXText(child) && !child.value.trim()) continue;
      const slot = t.isJSXElement(child) ? wordOf(valueOf(attribute(child, 'slot'))) : null;
      if (t.isJSXElement(child) && slot) child.openingElement.attributes = child.openingElement.attributes.filter((a) => written(a) !== 'slot');
      if (slot === 'container-start') slots.before.push(child);
      else if (slot === 'wrapper-start') slots.first.push(child);
      else if (slot === 'wrapper-end') slots.last.push(child);
      else if (slot === 'container-end' || !holdsSlides(child)) slots.after.push(child);
      else inRow.push(child);
    }
    const from = (name: string): t.Expression[] => spreads.map((a) => t.optionalMemberExpression(t.cloneNode(a.argument), t.identifier(name), false, true)).map((one) => (one.object.type === 'Identifier' ? t.memberExpression(one.object, t.identifier(name)) : one));
    const boxed = attributes.filter((a) => OF_BOX.test(written(a)) && !/^(?:className|class)$/.test(written(a)));
    if (spreads.length && !boxed.some((a) => written(a) === 'style')) for (const style of from('style')) boxed.push(t.jsxAttribute(t.jsxIdentifier('style'), t.jsxExpressionContainer(style)));
    const box = write(`<SwiperFrame><${tag} className={$classes} {...$rest}>{$before}<SwiperRow><${inner} className={$row}>{$first}<SwiperSlides>{$slides}</SwiperSlides>{$last}</${inner}></SwiperRow>{$after}</${tag}></SwiperFrame>`, {
      classes: classes(['swiper', ...way, ...own, ...from('className')]), row: classes(['swiper-wrapper', wordOf(valueOf(attribute(node, 'wrapperClass'))) ?? '']),
      rest: boxed, before: slots.before, first: slots.first, slides: inRow, last: slots.last, after: [...slots.after, ...ownControls(path, write)],
    });
    say(path);
    node.openingElement.attributes = attributes.filter((a) => !OF_BOX.test(written(a)));
    node.children = [box];
    close(node);
  }

  function say({ node, scope }: NodePath<t.JSXElement>): void {
    for (const a of node.openingElement.attributes) {
      const name = written(a);
      const values = t.isJSXAttribute(a) ? choices(valueOf(a), scope) : [];
      if (!name || values.every(isOff)) continue;
      const lost = NOWHERE.find(({ option }) => option.test(name));
      if (lost && !(name === 'grid' && values.every((one) => t.isNumericLiteral(entryOf(one, 'rows'), { value: 1 })))) notes.push({ severity: lost.severity, message: `\`${name}\` of <${local.Swiper}> does nothing here: ${lost.why}.`, at: a });
      for (const { option, name: inner, severity, why } of NOWHERE_IN) {
        if (option.test(name) && values.some((one) => entryOf(one, inner) && !isOff(entryOf(one, inner) as t.Expression))) notes.push({ severity, message: `\`${name}.${inner}\` of <${local.Swiper}> does nothing here: ${why}.`, at: a });
      }
    }
  }

  /** Whether a child is a slide, or may give some: anything but markup without one. */
  function holdsSlides(child: Child): boolean {
    if (t.isJSXElement(child) || t.isJSXText(child)) return t.isJSXElement(child) && (nameOf(child.openingElement) === local.SwiperSlide || (nameOf(child.openingElement) === 'Fragment' && child.children.some(holdsSlides)));
    if (t.isJSXFragment(child)) return child.children.some(holdsSlides);
    let [has, markup] = [false, false];
    t.traverseFast(child, (n) => {
      if (!t.isJSXElement(n)) return;
      markup = true;
      has ||= nameOf(n.openingElement) === local.SwiperSlide;
    });
    return has || !markup;
  }

  // ---- what turns the slides

  /** The arrows, dots and bar a Swiper draws itself, when it is told of none on the page. */
  function ownControls(path: NodePath<t.JSXElement>, write: ReturnType<typeof make>): Child[] {
    const { node, scope } = path;
    const isOwn = (option: string, names: readonly string[]): t.Expression[] | null => {
      const values = choices(valueOf(attribute(node, option)), scope).filter((one) => !isOff(one));
      const mine = values.filter((one) => !names.some((name) => { const el = entryOf(one, name); return el && !isOff(el); }));
      return mine.length && !names.some((name) => writtenLater(path, option, name)) ? mine : null;
    };
    const out: Child[] = [];
    if (isOwn('navigation', ['prevEl', 'nextEl'])) for (const [way, label, line] of [['prev', 'Previous slide', 'M9 2 2 10l7 8'], ['next', 'Next slide', 'm2 2 7 8-7 8']] as const) {
      out.push(write(`<SwiperControl way="${way}">{(control) => <button type="button" aria-label="${label}" disabled={control.isDisabled} onClick={control.press} className={$classes}><svg className="swiper-navigation-icon" viewBox="0 0 11 20" fill="none"><path d="${line}" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" /></svg></button>}</SwiperControl>`, {
        classes: classes(['swiper-button', `swiper-button-${way}`, { word: 'swiper-button-disabled', when: t.memberExpression(t.identifier('control'), t.identifier('isDisabled')) }, { word: 'swiper-button-lock', when: t.memberExpression(t.identifier('control'), t.identifier('isLocked')) }]),
      }));
    }
    const dots = isOwn('pagination', ['el']);
    if (dots) {
      const { classes: named, inside } = dotsOf(dots, write, null);
      out.push(write(`<div className={$classes}>{$dots}</div>`, { classes: classes(['swiper-pagination', ...named]), dots: inside }));
    }
    if (isOwn('scrollbar', ['el'])) out.push(write('<SwiperBar><div className="swiper-scrollbar swiper-scrollbar-horizontal"><SwiperGrip><div className="swiper-scrollbar-drag" /></SwiperGrip></div></SwiperBar>'));
    return out;
  }

  /** What stands in the box of the dots, and the classes that box has. */
  function dotsOf(options: readonly t.Expression[], write: ReturnType<typeof make>, of: t.Expression | null): { classes: string[]; inside: Child[] } {
    const says = (name: string): t.Expression | null => options.map((one) => entryOf(one, name)).find((one) => one !== null) ?? null;
    const type = wordOf(says('type')) ?? 'bullets';
    const which = of ? ' of={$of}' : '';
    const pieces: Record<string, t.Expression> = of ? { of: t.cloneNode(of) } : {};
    if (type === 'fraction') return { classes: ['swiper-pagination-fraction', 'swiper-pagination-horizontal'], inside: [write(`<SwiperDots${which}>{(dots) => <span><span className="swiper-pagination-current">{dots.current}</span> / <span className="swiper-pagination-total">{dots.total}</span></span>}</SwiperDots>`, pieces)] };
    if (type === 'progressbar') return { classes: ['swiper-pagination-progressbar', 'swiper-pagination-horizontal'], inside: [write(`<SwiperFill${which}><span className="swiper-pagination-progressbar-fill" /></SwiperFill>`, pieces)] };
    if (type === 'custom') return { classes: ['swiper-pagination-custom', 'swiper-pagination-horizontal'], inside: [] };
    const clickable = says('clickable');
    const isPressed = clickable && !isOff(clickable);
    const active = wordOf(says('bulletActiveClass')) ?? 'swiper-pagination-bullet-active';
    const drawn = says('renderBullet');
    const inner = drawn ? bulletOf(drawn) : null;
    if (drawn && !inner) notes.push({ severity: 'warning', message: 'What `pagination.renderBullet` writes is HTML for a page that cannot be read here: plain dots are drawn instead.', at: drawn });
    const press = isPressed ? ' role="button" aria-label={dot.label} onClick={dot.press}' : '';
    const bullet = write(`<span key={dot.index} className={$classes}${press}>{$inner}</span>`, {
      classes: classes([wordOf(says('bulletClass')) ?? 'swiper-pagination-bullet', { word: active, when: t.memberExpression(t.identifier('dot'), t.identifier('isActive')) }, ...(inner?.classes ?? [])]), inner: inner?.children ?? [],
    });
    return { classes: ['swiper-pagination-bullets', 'swiper-pagination-horizontal', ...(isPressed ? ['swiper-pagination-clickable'] : [])], inside: [write(`<SwiperDots${which}>{(dots) => dots.all.map((dot) => $bullet)}</SwiperDots>`, { ...pieces, bullet })] };
  }

  /** `` (index, className) => `<span class="${className}">${index + 1}</span>` `` as what stands in the bullet. */
  function bulletOf(draws: t.Expression): { classes: string[]; children: Child[] } | null {
    if (!t.isArrowFunctionExpression(draws) && !t.isFunctionExpression(draws)) return null;
    const [index, className] = draws.params;
    const last = t.isBlockStatement(draws.body) ? draws.body.body[0] : null;
    const code = t.isBlockStatement(draws.body) ? (draws.body.body.length === 1 && t.isReturnStatement(last) ? last.argument : null) : draws.body;
    if (!code || (index && !t.isIdentifier(index)) || (className && !t.isIdentifier(className))) return null;
    const pieces: (string | t.Expression)[] = [];
    const read = (node: t.Expression): void => {
      if (t.isParenthesizedExpression(node)) return read(node.expression);
      const word = wordOf(node);
      if (word !== null) pieces.push(word);
      else if (t.isTemplateLiteral(node)) node.quasis.forEach((quasi, i) => {
        pieces.push(quasi.value.cooked ?? '');
        const next = node.expressions[i];
        if (t.isExpression(next)) read(next);
      });
      // `'<span>' + (index + 1) + '</span>'`: a sum with a text in it is a text
      else if (t.isBinaryExpression(node, { operator: '+' }) && t.isExpression(node.left) && generate(node).code.match(/['"`]/)) {
        read(node.left);
        read(node.right);
      } else pieces.push(node);
    };
    read(code);
    // each piece of code by a mark no HTML has
    const holes: t.Expression[] = [];
    const html = pieces.map((piece) => (typeof piece === 'string' ? piece : `\u0001${holes.push(piece) - 1}\u0002`)).join('').trim();
    const [, tag, given = '', inside = ''] = /^<(\w+)([^>]*)>([^<]*)<\/\1>$/.exec(html) ?? [];
    if (!tag) return null;
    const named = /class(?:Name)?=["']([^"']*)["']/.exec(given)?.[1] ?? '';
    const extra: string[] = [];
    for (const word of named.split(/\s+/).filter(Boolean)) {
      const hole = /^\u0001(\d+)\u0002$/.exec(word);
      if (!hole) extra.push(word);
      else if (!t.isIdentifier(holes[Number(hole[1])], { name: className?.name ?? '' })) return null;
    }
    const children = inside.split(/(\u0001\d+\u0002)/).filter(Boolean).map((part): Child => {
      const hole = /^\u0001(\d+)\u0002$/.exec(part);
      const piece = hole ? holes[Number(hole[1])] : undefined;
      return piece ? t.jsxExpressionContainer(renamed(piece, index?.name)) : t.jsxText(part);
    });
    return { classes: extra, children };
  }

  function renamed(node: t.Expression, name: string | undefined): t.Expression {
    const dot = (): t.Expression => t.memberExpression(t.identifier('dot'), t.identifier('index'));
    if (t.isIdentifier(node, { name: name ?? '' })) return dot();
    const copy = t.cloneNode(node, true);
    traverse(t.file(t.program([t.expressionStatement(copy)])), {
      Identifier(path) {
        if (path.node.name === name && path.isReferencedIdentifier()) path.replaceWith(dot());
      },
    });
    return copy;
  }

  /** The buttons and boxes of the page that `navigation` and its like name: each is told what its Swiper says, and tells it of a press. */
  function turnControls(path: NodePath<t.JSXElement>): void {
    const { node, scope } = path;
    for (const [option, name] of [['navigation', 'prevEl'], ['navigation', 'nextEl'], ['pagination', 'el'], ['scrollbar', 'el']] as const) {
      const values = choices(valueOf(attribute(node, option)), scope);
      const given = [...values.map((one) => entryOf(one, name)), writtenLater(path, option, name)].filter((one): one is t.Expression => one !== null && !isOff(one));
      for (const said of new Map(given.map((one) => [generate(one).code, one])).values()) {
        const found = targetsOf(said, path);
        if (!found.length) notes.push({ severity: 'warning', message: `\`${option}.${name}\` of <${local.Swiper}> names an element that is not in this file: it does nothing here. Call slideNext() and slidePrev() of the instance from it.`, at: said });
        for (const target of found) {
          if (option === 'navigation') placeButton(target, name === 'nextEl' ? 'next' : 'prev');
          else if (option === 'pagination') {
            const write = make(target.path.node);
            const { classes: named, inside } = dotsOf(values, write, target.of);
            const { openingElement } = target.path.node;
            openingElement.attributes = [...openingElement.attributes.filter((a) => !/^(?:className|class)$/.test(written(a))), classAttribute([...classesOn(target.path.node), ...named])];
            target.path.node.children = inside;
            close(target.path.node);
          } else {
            const write = make(target.path.node);
            const { openingElement } = target.path.node;
            openingElement.attributes = [...openingElement.attributes.filter((a) => !/^(?:className|class)$/.test(written(a))), classAttribute([...classesOn(target.path.node), 'swiper-scrollbar-horizontal'])];
            target.path.node.children = [write('<SwiperGrip of={$of}><div className="swiper-scrollbar-drag" /></SwiperGrip>', { of: target.of })];
            close(target.path.node);
            replace(target.path, write('<SwiperBar of={$of}>{$bar}</SwiperBar>', { of: t.cloneNode(target.of), bar: [target.path.node] }));
          }
        }
      }
    }
  }

  function placeButton({ path, of }: Target, way: 'next' | 'prev'): void {
    const { node } = path;
    const name = free(path, 'control');
    const write = make(node);
    const tag = nameOf(node.openingElement);
    const asks = (state: string): t.Expression => t.memberExpression(t.identifier(name), t.identifier(state));
    const own = valueOf(attribute(node, 'onClick'));
    const press = own
      ? t.arrowFunctionExpression([t.identifier('event')], t.blockStatement([t.expressionStatement(t.isFunction(own) ? t.callExpression(own as t.Expression, own.params.length ? [t.identifier('event')] : []) : t.optionalCallExpression(own, [t.identifier('event')], true)), t.expressionStatement(t.callExpression(asks('press'), []))]))
      : asks('press');
    const { openingElement } = node;
    const disabled = valueOf(attribute(node, 'disabled'));
    const words = [...(names('swiper-button-disabled') ? [{ word: 'swiper-button-disabled', when: asks('isDisabled') }] : []), ...(names('swiper-button-lock') ? [{ word: 'swiper-button-lock', when: asks('isLocked') }] : [])];
    const key = attribute(node, 'key');
    const kept = openingElement.attributes.filter((a) => !/^(?:onClick|key)$/.test(written(a)) && !(words.length && /^(?:className|class)$/.test(written(a))) && !(written(a) === 'disabled'));
    if (words.length) kept.push(classAttribute([...classesOn(node), ...words]));
    // only a button can be turned off; anything else is styled by its class
    if (tag === 'button' || /Button$/.test(tag)) kept.push(t.jsxAttribute(t.jsxIdentifier('disabled'), t.jsxExpressionContainer(disabled ? t.logicalExpression('||', disabled, asks('isDisabled')) : asks('isDisabled'))));
    else if (disabled) kept.push(...openingElement.attributes.filter((a) => written(a) === 'disabled'));
    kept.push(t.jsxAttribute(t.jsxIdentifier('onClick'), t.jsxExpressionContainer(press)));
    openingElement.attributes = kept;
    const made = write(`<SwiperControl way="${way}" of={$of} {...$key}>{(${name}) => $button}</SwiperControl>`, { of, key: key ? [key] : [], button: node });
    replace(path, made);
  }

  /** `swiper.params.navigation.prevEl = prev.current`, as Swiper's own guide has it for refs. */
  function writtenLater(path: NodePath<t.JSXElement>, option: string, name: string): t.Expression | null {
    let found: t.Expression | null = null;
    path.traverse({
      AssignmentExpression({ node: { left, right } }) {
        if (!t.isMemberExpression(left) || !t.isIdentifier(left.property, { name })) return;
        let on: t.Node = left.object;
        while (t.isTSAsExpression(on) || t.isTSNonNullExpression(on) || t.isParenthesizedExpression(on)) on = on.expression;
        if ((t.isMemberExpression(on) || t.isOptionalMemberExpression(on)) && t.isIdentifier(on.property, { name: option })) found = right;
      },
    });
    return found;
  }

  /** The elements of the file a selector, a ref or a state names. */
  function targetsOf(said: t.Expression, from: NodePath<t.JSXElement>): Target[] {
    const plain = (node: t.Expression): t.Expression => (t.isTSAsExpression(node) || t.isTSNonNullExpression(node) || t.isParenthesizedExpression(node) ? plain(node.expression) : node);
    const value = plain(said);
    const found: Target[] = [];
    const all = (fits: (element: t.JSXElement, path: NodePath<t.JSXElement>) => boolean, of: () => t.Expression): Target[] => {
      traverse(ast, {
        JSXElement(path) {
          if (path.node !== from.node && fits(path.node, path)) found.push({ path, of: of() });
        },
      });
      return found;
    };
    if (t.isMemberExpression(value) && t.isIdentifier(value.property, { name: 'current' }) && t.isIdentifier(value.object)) {
      const { name } = value.object;
      refs.set(value, name);
      return all((element) => t.isIdentifier(valueOf(attribute(element, 'ref')), { name }), () => t.identifier(name));
    }
    if (t.isIdentifier(value)) {
      const binding = from.scope.getBinding(value.name);
      const pair = binding?.path.isVariableDeclarator() && t.isArrayPattern(binding.path.node.id) ? binding.path.node.id.elements : null;
      const set = t.isIdentifier(pair?.[0], { name: value.name }) ? pair[1] : null;
      // `const [prev, setPrev] = useState(null)` and `ref={setPrev}`
      if (t.isIdentifier(set)) return all((element) => {
        const ref = valueOf(attribute(element, 'ref'));
        const calls = t.isArrowFunctionExpression(ref) && t.isCallExpression(ref.body) ? ref.body.callee : ref;
        return t.isIdentifier(calls, { name: set.name });
      }, () => t.objectExpression([t.objectProperty(t.identifier('current'), t.identifier(value.name))]));
    }
    // a selector: what its last part names
    const [only = value, ...more] = choices(value, from.scope);
    if (more.length) return [];
    const parts = textParts(only);
    const last = parts && lastOf(parts);
    if (!last) return [];
    return all((element) => (last.kind === '.' ? hasClass(element, last.name) : sameName(valueOf(attribute(element, 'id')), last.name)), () => t.cloneNode(said));
  }

  /** A slide that is on its way shows a spinner on the web; `data-swiper-parallax` says what moves with the slides. */
  function placeParallax(): void {
    traverse(ast, {
      JSXElement(path) {
        const { node } = path;
        if (classesOn(node).some((one) => (wordOf(typeof one === 'string' ? t.stringLiteral(one) : one) ?? '').split(/\s+/).includes('swiper-lazy-preloader'))) {
          // what takes it away is Swiper's own script, when the picture is there
          if (path.parentPath.isJSXElement() || path.parentPath.isJSXFragment()) path.remove();
          return;
        }
        const given = node.openingElement.attributes.filter((a) => /^data-swiper-parallax/.test(written(a)));
        if (!given.length) return;
        const { isAcross = true } = around(path) ? (effects.get(around(path)?.node as t.Node) ?? {}) : {};
        const props = given.flatMap((a): Attribute[] => {
          const what = { 'data-swiper-parallax': isAcross ? 'x' : 'y', 'data-swiper-parallax-x': 'x', 'data-swiper-parallax-y': 'y', 'data-swiper-parallax-opacity': 'opacity', 'data-swiper-parallax-scale': 'scale' }[written(a)];
          return what && t.isJSXAttribute(a) ? [t.jsxAttribute(t.jsxIdentifier(what), a.value ? t.cloneNode(a.value) : null)] : [];
        });
        const key = attribute(node, 'key');
        node.openingElement.attributes = node.openingElement.attributes.filter((a) => !given.includes(a) && a !== key);
        replace(path, make(node)('<SwiperParallax {...$key} {...$props}>{$inner}</SwiperParallax>', { key: key ? [key] : [], props, inner: [node] }));
        path.skip();
      },
    });
  }
}

interface Effects {
  shades: 'whole' | 'sides' | null;
  isAcross: boolean;
}

/** An element in the place of another, which may stand in markup or in code. */
const replace = (path: NodePath<t.JSXElement>, made: t.JSXElement): void => {
  const holder = path.parent as unknown as Record<string, unknown>;
  const list = path.listKey ? (holder[path.listKey] as t.Node[]) : null;
  // the scopes stay as they were read: whoever comes next reads the tree anew
  if (list && typeof path.key === 'number') list[list.indexOf(path.node)] = made;
  else holder[String(path.key)] = made;
};

const isWord = (node: t.Expression, word: string): t.Expression => t.binaryExpression('===', t.cloneNode(node), t.stringLiteral(word));

/** An element that had nothing in it may have something now. */
function close({ openingElement, children }: t.JSXElement): void {
  if (children.length) openingElement.selfClosing = false;
}

const classAttribute = (words: Parameters<typeof classes>[0]): t.JSXAttribute => {
  const value = classes(words);
  return t.jsxAttribute(t.jsxIdentifier('className'), t.isStringLiteral(value) ? value : t.jsxExpressionContainer(value));
};

/** What is written as the class of an element. */
function classesOn(element: t.JSXElement): t.Expression[] {
  const value = valueOf(attribute(element, 'className') ?? attribute(element, 'class'));
  return value ? [value] : [];
}

/** Props a component hands on: what else its caller writes is among them. A list made in the file is not. */
function isHanded(node: t.Expression, scope: NodePath['scope']): boolean {
  return t.isIdentifier(node) && scope.getBinding(node.name)?.kind === 'param';
}

/** A name nothing around uses. */
function free(path: NodePath, wanted: string): string {
  let name = wanted;
  for (let i = 2; path.scope.hasBinding(name) || path.scope.hasGlobal(name); i++) name = `${wanted}${i}`;
  return name;
}

type Part = string | t.Expression;

/** A text as its pieces: `` `.next-${id}` `` is `.next-` and `id`. */
function textParts(node: t.Expression): Part[] | null {
  const word = wordOf(node);
  if (word !== null) return [word];
  if (t.isTemplateLiteral(node)) return node.quasis.flatMap((quasi, i): Part[] => [quasi.value.cooked ?? '', ...node.expressions.slice(i, i + 1).filter((e): e is t.Expression => t.isExpression(e))]).filter((part) => part !== '');
  if (t.isBinaryExpression(node, { operator: '+' }) && t.isExpression(node.left)) {
    const [left, right] = [textParts(node.left), textParts(node.right)];
    return left && right && [...left, ...right];
  }
  return t.isIdentifier(node) || t.isMemberExpression(node) ? [node] : null;
}

/** The class or the id the last part of a selector asks for. */
function lastOf(parts: readonly Part[]): { kind: '.' | '#'; name: Part[] } | null {
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (typeof part !== 'string') continue;
    const at = Math.max(part.lastIndexOf('.'), part.lastIndexOf('#'));
    if (at === -1) {
      if (/\s/.test(part)) return null;
      continue;
    }
    const name = [part.slice(at + 1), ...parts.slice(i + 1)].filter((one) => one !== '');
    return name.length && name.every((one) => typeof one !== 'string' || /^[\w-]+$/.test(one)) ? { kind: part[at] as '.' | '#', name } : null;
  }
  return null;
}

const spelled = (parts: readonly Part[]): string => parts.map((part) => (typeof part === 'string' ? part : `\${${generate(part).code}}`)).join('');

const sameName = (value: t.Expression | null, name: readonly Part[]): boolean => {
  const parts = value && textParts(value);
  return !!parts && spelled(parts) === spelled(name);
};

/** Whether a class of an element is written as the one that is asked for, in a text or among what `cn` puts together. */
function hasClass(element: t.JSXElement, name: readonly Part[]): boolean {
  const wanted = spelled(name);
  return classesOn(element).some((value) => {
    let has = false;
    t.traverseFast(value, (node) => {
      if (has || !t.isExpression(node)) return;
      const parts = textParts(node);
      has ||= !!parts && spelled(parts).split(/\s+/).includes(wanted);
    });
    return has;
  });
}
