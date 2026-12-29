import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { NativeContext, NativeConversion } from '../plan.js';
import { askedOf, kindOfTag, makesPictures, makesSounds } from './nodes.js';
import { attributeName, type FileView } from './file.js';
import { SVG_TAGS } from './svg.js';
import { isBehaviour } from '../libraries/ui-sdk.js';

/**
 * Types that are true on a phone. What a component takes keeps its names, so the code that uses it stays: `onClick`,
 * `className`, `children`. What those names hold is what a phone sends: `React.MouseEvent` is the event of a press,
 * `HTMLButtonElement` the native view behind a ref.
 */

/** A type of morph's own helpers, or of a package. */
export interface Named {
  from: string;
  name: string;
}

const own = (piece: string, name: string): Named => ({ from: `helper:${piece}`, name });
const HOST: Named = { from: 'react-native', name: 'HostInstance' };
const ELEMENT = own('element-types', 'ElementAttributes');
const SVG = own('element-svg', 'SvgAttributes');

/** What the attributes of each tag are called here; every other tag has the common ones. */
const BY_TAG: ReadonlyMap<string, Named> = new Map([
  ['a', own('element-types', 'LinkAttributes')],
  ['button', own('element-types', 'ButtonAttributes')],
  ['img', own('element-types', 'ImageAttributes')],
  ['td', own('element-types', 'CellAttributes')],
  ['th', own('element-types', 'CellAttributes')],
  ['input', own('form-text', 'TextFieldAttributes')],
  ['textarea', own('form-text', 'TextFieldAttributes')],
  ['select', own('form-select', 'SelectAttributes')],
  ['option', own('form-select', 'OptionAttributes')],
  ['form', own('form-form', 'FormAttributes')],
  ['fieldset', own('form-form', 'FieldsetAttributes')],
  ['label', own('form-label', 'LabelAttributes')],
  ['details', own('element-details', 'DetailsAttributes')],
  ['dialog', own('element-dialog', 'DialogAttributes')],
  ['video', own('element-media', 'VideoAttributes')],
  ['audio', own('element-media', 'MediaAttributes')],
  ['iframe', own('element-web', 'FrameAttributes')],
  ['canvas', own('element-canvas', 'CanvasAttributes')],
  ['meter', own('element-meter', 'MeterAttributes')],
  ['progress', own('element-meter', 'MeterAttributes')],
]);

/** React's attribute interfaces, `ButtonHTMLAttributes` and its like, by the tag they are for. */
const INTERFACES: Readonly<Record<string, string>> = {
  Anchor: 'a', Button: 'button', Img: 'img', Td: 'td', Th: 'th', Input: 'input', Textarea: 'textarea', Select: 'select', Option: 'option', Form: 'form', Fieldset: 'fieldset', Label: 'label',
  Details: 'details', Dialog: 'dialog', Video: 'video', Audio: 'audio', Media: 'audio', Iframe: 'iframe', Canvas: 'canvas', Meter: 'meter', Progress: 'progress',
};

export const attributesOf = (tag: string): Named => (SVG_TAGS.has(tag) ? SVG : (BY_TAG.get(tag) ?? ELEMENT));

/** What a ref to an element holds, by the browser's name for it. */
function instanceOf(ctx: NativeContext, name: string): Named {
  if (name === 'HTMLButtonElement') return askedOf(ctx.conversion).has(name) ? own('element-types', 'ButtonElement') : HOST;
  if (name === 'HTMLImageElement') return own('element-types', 'ImageElement');
  // the helper that takes the ref gives the view of an svg, not react-native-svg's component
  if (name === 'SVGSVGElement') return HOST;
  if (/^HTML(?:Input|TextArea|Select)Element$/.test(name)) return own('form-scope', 'FieldElement');
  if (name === 'HTMLFormElement') return own('form-scope', 'FormElement');
  if (name === 'HTMLDetailsElement') return own('element-details', 'DetailsElement');
  if (name === 'HTMLDialogElement') return own('element-dialog', 'DialogElement');
  if (name === 'HTMLCanvasElement') return own('canvas-element', 'CanvasElement');
  if (/^HTML(?:Video|Audio|Media)Element$/.test(name)) return own('element-media', 'MediaElement');
  const svg = /^SVG(\w+)Element$/.exec(name)?.[1];
  if (svg) {
    const tag = [...SVG_TAGS].find(([key]) => key.toLowerCase() === svg.toLowerCase());
    return tag ? { from: 'react-native-svg', name: tag[1] } : HOST;
  }
  return HOST;
}

function instanceOfTag(ctx: NativeContext, tag: string): Named {
  const svg = tag === 'svg' ? undefined : SVG_TAGS.get(tag);
  return svg ? { from: 'react-native-svg', name: svg } : instanceOf(ctx, kindOfTag(tag));
}

const DRAWN_2D = /^(?:Canvas(?:Direction|FillRule|Gradient|ImageSource|LineCap|LineJoin|Path|Pattern|RenderingContext2D(?:Settings)?|TextAlign|TextBaseline)|DOMMatrix2DInit|GlobalCompositeOperation|ImageData|ImageBitmap|ImageSmoothingQuality|Path2D|TextMetrics)$/;
const DRAWN_GL = /^WebGL(?:2?RenderingContext|ActiveInfo|Buffer|ContextAttributes|Framebuffer|Program|Query|Renderbuffer|Sampler|Shader|ShaderPrecisionFormat|Sync|Texture|TransformFeedback|UniformLocation|VertexArrayObject)$/;

const SOUND = /^(?:BaseAudioContext|BiquadFilterType|OscillatorType|Audio(?:Context|Node|Param|Buffer|BufferSourceNode)|(?:Analyser|BiquadFilter|Convolver|Delay|Gain|Oscillator|StereoPanner|WaveShaper)Node)$/;

/** The types of what draws on a canvas or makes a sound, which a project without the DOM's types does not have. */
function drawingType(name: string): Named | null {
  if (DRAWN_2D.test(name)) return own('canvas-2d-types', name);
  if (DRAWN_GL.test(name)) return own('canvas-gl-types', name);
  if (SOUND.test(name)) return own('browser-sound', name);
  if (/^(?:DOMPoint(?:ReadOnly)?|SVGPoint)$/.test(name)) return own('element-geometry', 'DOMPoint');
  if (name === 'TexImageSource') return own('canvas-gl-types', 'TextureSource');
  return name === 'OffscreenCanvas' ? own('canvas-element', 'CanvasLike') : /^(?:DOMMatrix(?:ReadOnly)?|SVGMatrix)$/.test(name) ? own('canvas-matrix', 'DOMMatrix') : name === 'OffscreenCanvasRenderingContext2D' ? own('canvas-2d-types', 'CanvasRenderingContext2D') : null;
}

const isNode = (name: string): boolean => /^(?:HTML\w*|SVG\w*)Element$|^(?:Element|Node|EventTarget)$/.test(name);

/** Whether a type is the attributes of an `<svg>`, alone or with more: `ComponentProps<'svg'> & { size?: number }`. */
export function holdsSvgAttributes(ctx: NativeContext, type: t.TSType, depth = 0): boolean {
  if (t.isTSParenthesizedType(type)) return holdsSvgAttributes(ctx, type.typeAnnotation, depth);
  if (t.isTSIntersectionType(type)) return type.types.some((one) => holdsSvgAttributes(ctx, one, depth));
  if (!t.isTSTypeReference(type)) return false;
  return isSvgName(ctx, type.typeName, type.typeParameters?.params ?? [], depth);
}

function isSvgName(ctx: NativeContext, name: t.TSEntityName, args: readonly t.TSType[], depth: number): boolean {
  const react = reactNameOf(name, reactNames(ctx));
  // `Partial<SVGProps<SVGSVGElement>>`: still the attributes, whatever is asked of them or left out
  if (t.isIdentifier(name) && args[0] && (/^(?:Partial|Required|Readonly|Omit)$/.test(name.name) || react === 'PropsWithChildren')) return holdsSvgAttributes(ctx, args[0], depth + 1);
  if (react === 'SVGProps' || react === 'SVGAttributes') return true;
  const [first] = args;
  if (react && /^ComponentProps/.test(react)) return t.isTSLiteralType(first) && t.isStringLiteral(first.literal, { value: 'svg' });
  if (react || !t.isIdentifier(name) || depth > 4) return false;
  for (const statement of ctx.ast.program.body) {
    const own = t.isExportNamedDeclaration(statement) ? statement.declaration : statement;
    if (t.isTSTypeAliasDeclaration(own) && own.id.name === name.name) return holdsSvgAttributes(ctx, own.typeAnnotation, depth + 1);
    if (t.isTSInterfaceDeclaration(own) && own.id.name === name.name) return (own.extends ?? []).some(({ expression, typeParameters }) => t.isTSEntityName(expression) && isSvgName(ctx, expression, typeParameters?.params ?? [], depth + 1));
  }
  return false;
}

/** Whether the files a conversion speaks of are ones chosen on the phone. */
export function picksFiles(conversion: NativeConversion): boolean {
  let picks = picking.get(conversion);
  if (picks === undefined) picking.set(conversion, (picks = [...conversion.files.values()].some((file) => /\bFileList\b|type=["']file["']|react-dropzone/.test(file.code))));
  return picks;
}
const picking = new WeakMap<NativeConversion, boolean>();


/** Rewrites the types of a file in place. */
export function applyTypes(view: FileView): void {
  const { ctx } = view;
  const fromReact = reactNames(ctx);
  const picks = picksFiles(ctx.conversion);
  // what a form hands over can be read; React Native's own FormData can only be filled and sent
  const readsForms = /<form\b/.test(ctx.code) && !/new FormData\(\s*\)/.test(ctx.code);
  const name = (named: Named): string => (named.from.startsWith('helper:') ? ctx.helper(named.from.slice('helper:'.length), named.name, { type: true }) : ctx.use(named.from, named.name, { type: true, ...(SVG_NAMES[named.name] && named.from === 'react-native-svg' ? { as: SVG_NAMES[named.name] } : {}) }));
  const type = (named: Named, ...args: (t.TSType | undefined)[]): t.TSTypeReference => {
    const given = args.filter((a): a is t.TSType => !!a);
    // the one shape of react-native-svg whose type asks for the props it is given besides
    if (named.from === 'react-native-svg' && named.name === 'G' && !given.length) given.push(t.tsObjectKeyword());
    return t.tsTypeReference(t.identifier(name(named)), given.length ? t.tsTypeParameterInstantiation(given) : null);
  };
  /** The attributes of a tag, with the ref React 19 passes among them. */
  const withRef = (tag: string): t.TSTypeReference => {
    const instance = instanceOfTag(ctx, tag);
    return type(own('element-types', 'WithRef'), type(attributesOf(tag)), instance === HOST ? undefined : type(instance));
  };
  const words = (node: t.TSType | undefined): string[] | null => {
    const parts = t.isTSUnionType(node) ? node.types : node ? [node] : [];
    const found = parts.flatMap((p) => (t.isTSLiteralType(p) && t.isStringLiteral(p.literal) ? [p.literal.value] : []));
    return found.length && found.length === parts.length ? found : null;
  };
  /** The first type argument as the browser's name of an element: `HTMLFormElement`. */
  const elementName = (node: t.TSType | undefined): string | null => (t.isTSTypeReference(node) && t.isIdentifier(node.typeName) ? node.typeName.name : null);

  const rewritten = (react: string, args: readonly t.TSType[]): t.TSType | null => {
    const [first, second] = args;
    const tag = words(first)?.[0];
    const target = elementName(first);
    const event = (named: Named): t.TSType => type(named, target && isNode(target) && instanceOf(ctx, target) !== HOST ? type(instanceOf(ctx, target)) : undefined);
    const handler = (named: t.TSType): t.TSType => type(own('element-events', 'EventHandler'), named);
    switch (react) {
      case 'ComponentProps':
      case 'ComponentPropsWithRef':
        return tag ? withRef(tag) : null;
      case 'ComponentPropsWithoutRef':
        return tag ? type(attributesOf(tag)) : null;
      case 'ElementRef':
      case 'ComponentRef':
        return tag ? type(instanceOfTag(ctx, tag)) : null;
      case 'HTMLProps':
        return type(own('element-types', 'WithRef'), type(ELEMENT));
      case 'DetailedHTMLProps':
        return type(own('element-types', 'WithRef'), first, second);
      case 'SVGProps':
        return type(own('element-types', 'WithRef'), type(SVG));
      case 'SVGAttributes':
        return type(SVG);
      case 'MouseEvent':
        return type(own('element-events', 'PressEvent'));
      case 'MouseEventHandler':
        return type(own('element-events', 'PressHandler'));
      case 'PointerEvent':
        return type(own('element-pointer', 'PointerEvent'));
      case 'PointerEventHandler':
        return type(own('element-pointer', 'PointerHandler'));
      case 'TouchEvent':
        return type(own('element-pointer', 'TouchEvent'));
      case 'TouchEventHandler':
        return type(own('element-pointer', 'TouchHandler'));
      case 'ChangeEvent':
        return type(own('form-field', 'ChangeEvent'));
      case 'ChangeEventHandler':
        return type(own('form-field', 'ChangeHandler'));
      case 'FormEvent':
      case 'SubmitEvent':
      case 'FormEventHandler':
      case 'SubmitEventHandler': {
        const field = target !== null && /^HTML(?:Input|TextArea|Select)Element$/.test(target);
        if (/Handler$/.test(react)) return type(field ? own('form-field', 'ChangeHandler') : own('form-form', 'SubmitHandler'));
        return type(field ? own('form-field', 'ChangeEvent') : own('form-form', 'SubmitEvent'));
      }
      case 'KeyboardEvent':
        return event(own('element-events', 'KeyEvent'));
      case 'KeyboardEventHandler':
        return handler(event(own('element-events', 'KeyEvent')));
      case 'ClipboardEvent':
        return event(own('element-events', 'PasteEvent'));
      case 'ClipboardEventHandler':
        return handler(event(own('element-events', 'PasteEvent')));
      case 'FocusEvent':
        return event(own('element-events', 'FocusEvent'));
      case 'FocusEventHandler':
        return handler(event(own('element-events', 'FocusEvent')));
      case 'UIEvent':
        return event(own('element-events', 'UIEvent'));
      case 'UIEventHandler':
        return handler(event(own('element-events', 'UIEvent')));
      case 'AnimationEvent':
      case 'TransitionEvent':
        return type(own('motion-ended', react));
      case 'AnimationEventHandler':
      case 'TransitionEventHandler':
        return handler(type(own('motion-ended', react.slice(0, -'Handler'.length))));
      case 'DragEvent':
        return event(own('element-drag-data', 'DragEvent'));
      case 'DragEventHandler':
        return handler(event(own('element-drag-data', 'DragEvent')));
      case 'SyntheticEvent':
      case 'WheelEvent':
      case 'InputEvent':
      case 'CompositionEvent':
      case 'InvalidEvent':
        return event(own('element-events', 'SyntheticEvent'));
      case 'ReactEventHandler':
      case 'EventHandler':
        return react === 'EventHandler' && first ? handler(first) : handler(event(own('element-events', 'SyntheticEvent')));
      // names React 18's types had
      case 'VFC':
      case 'VoidFunctionComponent':
      case 'SFC':
      case 'StatelessComponent':
        return type({ from: 'react', name: 'FC' }, first);
      case 'ReactText':
        return t.tsUnionType([t.tsStringKeyword(), t.tsNumberKeyword()]);
      case 'ReactChild':
        return t.tsUnionType([type({ from: 'react', name: 'ReactElement' }, t.tsAnyKeyword()), t.tsStringKeyword(), t.tsNumberKeyword()]);
      case 'ReactFragment':
        return t.tsTypeReference(t.identifier('Iterable'), t.tsTypeParameterInstantiation([type({ from: 'react', name: 'ReactNode' })]));
      default: {
        if (react === 'DOMAttributes') return type(ELEMENT);
        const kind = /^(\w*?)HTMLAttributes$/.exec(react)?.[1];
        if (kind === undefined) return null;
        return type(attributesOf(INTERFACES[kind] ?? 'div'));
      }
    }
  };

  const isOfReact = (node: t.Node, member: string): boolean => t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.object) && (fromReact.get(node.object.name) === '*' || fromReact.get(node.object.name) === 'default') && t.isIdentifier(node.property, { name: member });
  const isTyped = /\.tsx?$/.test(ctx.file);
  const anything = (): t.TSTypeParameterInstantiation => t.tsTypeParameterInstantiation([t.tsAnyKeyword()]);
  /** `.filter(isValidElement)` */
  const openCheck = (path: NodePath): void => {
    if (!path.parentPath?.isTSInstantiationExpression() && !path.parentPath?.isImportSpecifier()) path.replaceWith(t.tsInstantiationExpression(path.node as t.Expression, anything()));
  };
  /** What is read of an element that was only asked whether it is one: `child.props.name`. */
  const openProps = ({ node, scope }: NodePath<t.CallExpression>): void => {
    const [element] = node.arguments;
    if (node.typeParameters || !t.isIdentifier(element)) return;
    for (const { parentPath } of scope.getBinding(element.name)?.referencePaths ?? []) {
      if (!parentPath?.isMemberExpression() || parentPath.node.computed || !t.isIdentifier(parentPath.node.property, { name: 'props' }) || parentPath.parentPath.isTSAsExpression() || !t.isIdentifier(parentPath.node.object)) continue;
      parentPath.replaceWith(t.tsAsExpression(parentPath.node, t.tsAnyKeyword()));
      parentPath.skip();
    }
  };
  // what a function gives back is read by nobody who asks for its props
  const isReturned = (path: NodePath): boolean => !!path.parentPath?.isTSTypeAnnotation() && !!path.parentPath.parentPath?.isFunction() && path.parentPath.key === 'returnType';

  const scrollers = givenScrollers(view);
  // `CSSProperties & { '--gap': string }`: variables go to what is inside in another way than styles do, and are no part of one
  const isStyle = (name: t.Node): boolean => t.isTSEntityName(name) && reactNameOf(name, fromReact) === 'CSSProperties';
  const isVariable = (member: t.TSTypeElement): boolean => t.isTSPropertySignature(member) && t.isStringLiteral(member.key) && member.key.value.startsWith('--');
  view.program.traverse({
    TSIntersectionType(path) {
      const style = path.node.types.find((one) => t.isTSTypeReference(one) && isStyle(one.typeName));
      if (style && path.node.types.every((one) => one === style || (t.isTSTypeLiteral(one) && one.members.every(isVariable)))) path.replaceWith(style);
    },
    ReferencedIdentifier(path: NodePath<t.Identifier | t.JSXIdentifier>) {
      const { node, parent, parentPath } = path;
      // `isValidElement(child) && child.props.name`: the props of an element were anything until React 19's types
      if (!isTyped || !t.isIdentifier(node) || fromReact.get(node.name) !== 'isValidElement' || path.scope.getBinding(node.name)?.kind !== 'module') return;
      if (t.isCallExpression(parent) && parent.callee === node) openProps(parentPath as NodePath<t.CallExpression>);
      else openCheck(path);
    },
    MemberExpression(path) {
      const { node, parentPath } = path;
      if (!isTyped || !isOfReact(node, 'isValidElement')) return;
      if (parentPath.isCallExpression() && parentPath.node.callee === node) openProps(parentPath);
      else openCheck(path);
    },
    CallExpression({ node }) {
      const { callee } = node;
      const isClone = t.isIdentifier(callee) ? fromReact.get(callee.name) === 'cloneElement' : isOfReact(callee, 'cloneElement');
      if (isClone && isTyped && !node.typeParameters && node.arguments.length > 1) node.typeParameters = anything();
      const isRef = t.isIdentifier(callee) ? fromReact.get(callee.name) === 'useRef' : isOfReact(callee, 'useRef');
      // `useRef<number>()`: React 19's types want the value it starts with to be written
      if (isRef && !node.arguments.length && isTyped) node.arguments.push(t.identifier('undefined'));
    },
    NewExpression(path) {
      // `new Promise((done) => setTimeout(done, 500))`: React Native's timer takes a function that asks for nothing
      if (/\.tsx?$/.test(ctx.file) && !path.node.typeParameters && waitsOnly(path)) path.node.typeParameters = t.tsTypeParameterInstantiation([t.tsVoidKeyword()]);
    },
    TSTypeReference(path) {
      const { typeName, typeParameters } = path.node;
      const react = reactNameOf(typeName, fromReact);
      if (react === 'CSSProperties') {
        const style = type({ from: 'react-native', name: 'TextStyle' });
        return void path.replaceWith(isTaken(path) ? type({ from: 'react-native', name: 'StyleProp' }, style) : style);
      }
      if (react) {
        const next = rewritten(react, typeParameters?.params ?? []);
        if (next) path.replaceWith(next);
        else if (react === 'ReactElement' && !typeParameters && !isReturned(path)) path.node.typeParameters = t.tsTypeParameterInstantiation([t.tsAnyKeyword()]);
        return;
      }
      // React 19's types have no JSX namespace of their own to find without an import
      if (t.isTSQualifiedName(typeName) && t.isIdentifier(typeName.left, { name: 'JSX' }) && typeName.right.name === 'Element' && !fromReact.has('JSX')) return void path.replaceWith(type({ from: 'react', name: 'ReactElement' }, isReturned(path) ? undefined : t.tsAnyKeyword()));
      const space = t.isTSQualifiedName(typeName) ? leftmost(typeName) : null;
      if (space?.name === 'JSX' && !fromReact.has('JSX') && isTyped) return void (space.name = ctx.use('react', 'JSX', { type: true }));
      if (!t.isIdentifier(typeName) || declares(path.scope, typeName.name, ctx) || isBehaviour(ctx, path)) return;
      if (scrollers.has(path.node) && isNode(typeName.name)) return void path.replaceWith(type({ from: 'react-native', name: 'ScrollViewInstance' }));
      // the files a file field gives are the phone's: a name, a type, a size and an address
      const file = typeName.name === 'FileList' ? 'PickedFiles' : typeName.name === 'File' && picks ? 'PickedFile' : typeName.name === 'FormData' && readsForms ? 'FormEntries' : null;
      if (file) return void path.replaceWith(type(own('form-scope', file)));
      if (/^(?:KeyframeAnimationOptions|KeyframeEffectOptions)$/.test(typeName.name)) return void path.replaceWith(type(own('element-play', 'PlayOptions')));
      if (typeName.name === 'Animation' && ctx.writes.some((w) => w.what === 'animation')) return void path.replaceWith(type(own('element-animation', 'ElementAnimation')));
      if (typeName.name === 'FileReader' && picks) return void path.replaceWith(type(own('form-file-reader', 'PickedFileReader')));
      const drawn = drawingType(typeName.name);
      if (drawn) return void path.replaceWith(type(drawn));
      // what code makes is no view; a type that both fit is right for either
      if (typeName.name === 'HTMLCanvasElement' && makesCanvases(ctx.conversion) && !isHeld(path, ctx.code)) return void path.replaceWith(type(own('canvas-element', 'CanvasLike')));
      if (typeName.name === 'HTMLImageElement' && makesPictures(ctx)) return void path.replaceWith(type(own('browser-image', 'ImageElement')));
      if (/^HTML(?:Audio|Media)Element$/.test(typeName.name) && makesSounds(ctx)) return void path.replaceWith(type(own('browser-audio', 'Audio')));
      if (!isNode(typeName.name)) return;
      // `{ key: string; target: EventTarget | null }`: an event as any library sends it, of which nothing is known before it is asked
      if (typeName.name === 'EventTarget' && path.findParent((p) => p.isTSPropertySignature() || p.isFunction())?.isTSPropertySignature()) return void path.replaceWith(t.tsUnknownKeyword());
      const instance = instanceOf(ctx, typeName.name);
      path.replaceWith(type(instance === HOST && isOnScroller(view, path) ? { from: 'react-native', name: 'ScrollViewInstance' } : instance));
    },
    TSIndexedAccessType(path) {
      // `JSX.IntrinsicElements['button']`
      const { objectType, indexType } = path.node;
      if (!t.isTSTypeReference(objectType) || !t.isTSQualifiedName(objectType.typeName) || objectType.typeName.right.name !== 'IntrinsicElements') return;
      const tag = words(indexType)?.[0];
      if (tag) path.replaceWith(withRef(tag));
    },
    TSInterfaceDeclaration(path) {
      const { node } = path;
      for (const base of node.extends ?? []) {
        if (isStyle(base.expression)) {
          node.body.body = node.body.body.filter((member) => !isVariable(member));
          base.expression = t.identifier(ctx.use('react-native', 'TextStyle', { type: true }));
          continue;
        }
        const { expression } = base;
        const react = t.isTSEntityName(expression) ? reactNameOf(expression, fromReact) : null;
        const next = react ? rewritten(react, base.typeParameters?.params ?? []) : null;
        if (!t.isTSTypeReference(next)) continue;
        base.expression = next.typeName;
        base.typeParameters = next.typeParameters ?? null;
      }
    },
  });
}

const made = new WeakMap<NativeConversion, boolean>();
/** Whether a file of the conversion makes a canvas, which it may hand to any other. */
function makesCanvases(conversion: NativeConversion): boolean {
  let does = made.get(conversion);
  if (does === undefined) made.set(conversion, (does = [...conversion.files.values()].some((file) => /createElement\(\s*['"]canvas['"]|\bnew\s+OffscreenCanvas\b/.test(file.code))));
  return does;
}

/** Whether a type is what a ref holds: `useRef<HTMLCanvasElement>(null)`, `RefObject<HTMLCanvasElement | null>`. */
function isHeld(path: NodePath, code: string): boolean {
  const holder = path.findParent((p) => p.isTSTypeParameterInstantiation())?.parent;
  const name = t.isCallExpression(holder) ? holder.callee : t.isTSTypeReference(holder) ? holder.typeName : null;
  const last = t.isIdentifier(name) ? name.name : t.isMemberExpression(name) && t.isIdentifier(name.property) ? name.property.name : t.isTSQualifiedName(name) ? name.right.name : '';
  // one that no element is given holds what code put in it
  const { id } = t.isCallExpression(holder) ? ((path.findParent((p) => p.isVariableDeclarator())?.node ?? {}) as Partial<t.VariableDeclarator>) : {};
  if (t.isIdentifier(id) && !new RegExp(`\\bref=\\{[^}]*\\b${id.name}\\b`).test(code)) return false;
  return /ref/i.test(last);
}

/** Whether a type is that of `useRef<HTMLDivElement>(null)`, whose ref is put on boxes that scroll and on nothing else: a ScrollView gives more than its view. */
function isOnScroller({ ctx }: FileView, path: NodePath): boolean {
  const holder = path.findParent((p) => p.isTSTypeParameterInstantiation())?.parentPath;
  const made = holder?.isCallExpression() && holder.parentPath?.isVariableDeclarator() ? holder.parentPath.node.id : null;
  if (!t.isIdentifier(made)) return false;
  const boxes = (path.scope.getBinding(made.name)?.referencePaths ?? []).flatMap(({ parentPath: value }) => {
    const attribute = value?.isJSXExpressionContainer() ? value.parentPath : null;
    return attribute?.isJSXAttribute() && attributeName(attribute.node) === 'ref' && attribute.parentPath?.isJSXOpeningElement() ? [ctx.elements.get(attribute.parentPath.node.start ?? -1)?.host] : [];
  });
  return boxes.length > 0 && boxes.every((host) => host?.name === 'ScrollView' && host.from === 'react-native');
}

/** Whether a promise is only there to wait: all it does with its end is hand it to a timer. */
function waitsOnly(path: NodePath<t.NewExpression>): boolean {
  const [run] = path.get('arguments');
  const [done] = run?.isFunction() ? run.node.params : [];
  if (!t.isIdentifier(path.node.callee, { name: 'Promise' }) || path.scope.hasBinding('Promise', true) || !run?.isFunction() || !t.isIdentifier(done) || done.typeAnnotation) return false;
  const uses = run.scope.getBinding(done.name)?.referencePaths ?? [];
  return uses.length > 0 && uses.every((use) => use.key === 0 && use.listKey === 'arguments' && t.isCallExpression(use.parent) && t.isIdentifier(use.parent.callee, { name: 'setTimeout' }));
}

/** Whether a type is the one of a prop or a parameter: a style that is handed over can be a list of styles on a phone. */
function isTaken(path: NodePath): boolean {
  let at = path;
  while (at.parentPath && (at.parentPath.isTSUnionType() || at.parentPath.isTSParenthesizedType())) at = at.parentPath;
  const holder = at.parentPath?.isTSTypeAnnotation() ? at.parentPath.parentPath : null;
  return !!holder && (holder.isTSPropertySignature() || (holder.isIdentifier() && (holder.listKey === 'params' || (holder.parentPath?.isAssignmentPattern() === true && holder.parentPath.listKey === 'params'))));
}

/** The types of refs a component is given and puts on a box that scrolls: `forwardRef<HTMLDivElement, Props>((props, ref) => …)`, `ref: Ref<HTMLDivElement>`. */
function givenScrollers({ ctx, elements }: FileView): Set<t.Node> {
  const found = new Set<t.Node>();
  const add = (type: t.Node | null | undefined): void => {
    if (type) t.traverseFast(type, (node) => void (t.isTSTypeReference(node) && found.add(node)));
  };
  for (const { node, scope } of elements) {
    const { host } = ctx.plan(node);
    if (host?.name !== 'ScrollView' || host.from !== 'react-native') continue;
    const ref = node.openingElement.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && attributeName(a) === 'ref');
    const held = t.isJSXExpressionContainer(ref?.value) ? ref.value.expression : null;
    const binding = t.isIdentifier(held) ? scope.getBinding(held.name) : undefined;
    if (binding?.kind !== 'param') continue;
    add(binding.identifier.typeAnnotation);
    const call = binding.path.getFunctionParent()?.parent ?? binding.path.parent;
    if (t.isCallExpression(call) && t.isIdentifier(t.isMemberExpression(call.callee) ? call.callee.property : call.callee, { name: 'forwardRef' })) add(call.typeParameters?.params[0]);
  }
  return found;
}

const SVG_NAMES: Readonly<Record<string, string>> = { Text: 'SvgText', Image: 'SvgImage', Symbol: 'SvgSymbol' };

/** The names a file has imported from React, by the name it uses; `*` for the namespace itself. */
function reactNames(ctx: NativeContext): Map<string, string> {
  const names = new Map<string, string>();
  for (const statement of ctx.ast.program.body) {
    if (!t.isImportDeclaration(statement) || statement.source.value !== 'react') continue;
    for (const s of statement.specifiers) names.set(s.local.name, t.isImportSpecifier(s) ? (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) : '*');
  }
  return names;
}

/** The `JSX` of `JSX.IntrinsicElements`. */
const leftmost = (name: t.TSQualifiedName): t.Identifier | null => (t.isTSQualifiedName(name.left) ? leftmost(name.left) : t.isIdentifier(name.left) ? name.left : null);

/** `React.MouseEvent` and an imported `MouseEvent` alike: what React calls it. The global React namespace needs no import. */
function reactNameOf(name: t.TSEntityName, fromReact: ReadonlyMap<string, string>): string | null {
  if (t.isIdentifier(name)) {
    const imported = fromReact.get(name.name);
    return imported && imported !== '*' ? imported : null;
  }
  if (t.isTSQualifiedName(name) && t.isIdentifier(name.left)) return fromReact.get(name.left.name) === '*' || name.left.name === 'React' ? name.right.name : null;
  return null;
}

/** Whether the file has a type or a value of its own by that name. */
function declares(scope: { hasBinding(name: string, noGlobals?: boolean): boolean }, name: string, ctx: NativeContext): boolean {
  if (scope.hasBinding(name, true)) return true;
  return ctx.ast.program.body.some((s) => {
    const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
    return (t.isTSInterfaceDeclaration(d) || t.isTSTypeAliasDeclaration(d)) && d.id.name === name;
  });
}
