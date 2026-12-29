import * as t from '@babel/types';
import type { At, FormComponent, FormUnit } from '../../../form/types.js';
import { walkComponent } from '../../../form/walk.js';
import { motionType } from './attributes.js';
import { isProject } from './hooks.js';
import type { Asked } from './remedy.js';

/** Packages that are the same thing for another framework, by the one React has. */
const SAME: Record<string, string> = {
  '@lucide/vue': 'lucide-react', 'lucide-vue-next': 'lucide-react', '@lucide/svelte': 'lucide-react', 'lucide-svelte': 'lucide-react', 'lucide-angular': 'lucide-react',
  'motion-v': 'framer-motion',
};
/** Packages that only work inside the framework they are for. */
const BOUND = /^(vue|@vue\/|@vueuse\/|vue-|pinia|vuex|nuxt|#|reka-ui|radix-vue|vaul-vue|vee-validate|svelte|@sveltejs\/|svelte-|bits-ui|@melt-ui\/|melt|@angular\/|@ngrx\/|@angular-primitives|rxjs)/;

/** Imports of the other framework's files and packages, by React's. */
export function imports(unit: FormUnit, asked: Asked): void {
  const at: At = { file: unit.file, line: 1, column: 0, endLine: 1, endColumn: 0 };
  const written = (from: string): string => from.replace(/\.(vue|svelte)$/, '');
  // `export { default as Card } from './Card.vue'`
  for (const s of unit.module) if ((t.isExportNamedDeclaration(s) || t.isExportAllDeclaration(s)) && s.source) s.source = t.stringLiteral(written(s.source.value));
  for (const i of unit.imports) {
    // `./Card.vue` is written as Card.tsx, which is imported without its ending
    if (isProject(i.from)) i.from = written(i.from);
    else if (Object.hasOwn(SAME, i.from)) i.from = SAME[i.from]!;
    else if (BOUND.test(i.from)) asked.refuse('react-package', `${i.local || i.from} comes from ${i.from}, which only works in the framework it is made for.`, at);
  }
}

/** `typeof rows.value` names the type of what a ref or a computed holds. In React the name alone is that value. */
function typesOfValues(unit: FormUnit): void {
  const visit = (value: unknown, names: ReadonlyMap<string, unknown>): void => {
    if (!value || typeof value !== 'object' || value instanceof Map) return;
    if (Array.isArray(value)) return value.forEach((v) => visit(v, names));
    if (t.isNode(value) && t.isTSTypeQuery(value) && t.isTSQualifiedName(value.exprName) && t.isIdentifier(value.exprName.left) && value.exprName.right.name === 'value') {
      const { left } = value.exprName;
      if (['cell', 'derived'].includes(String(names.get(left.name)))) value.exprName = left;
    }
    for (const [key, v] of Object.entries(value)) if (key !== 'loc' && key !== 'at') visit(v, names);
  };
  if (unit.source === 'vue') for (const of of [...unit.components, ...unit.hooks]) visit(of, of.names);
}

/**
 * Motion for Vue has the props of an element it moves in two types, `MotionProps<'button'> & MotionHTMLAttributes<'button'>`.
 * Motion for React has one, `HTMLMotionProps<'button'>`, and its own `MotionProps` takes no tag.
 */
function motionTypes(unit: FormUnit): void {
  const vue = unit.source === 'vue' ? unit.imports.filter((i) => i.from === SAME['motion-v'] && /^Motion(HTMLAttributes|Props)$/.test(i.imported)) : [];
  if (!vue.length) return;
  const imported = (n: unknown): string | null => {
    const name = t.isNode(n) && t.isTSTypeReference(n) && t.isIdentifier(n.typeName) ? n.typeName.name : null;
    return vue.find((i) => i.local === name)?.imported ?? null;
  };
  const tagOf = (n: t.TSType): string | null => {
    const [tag] = t.isTSTypeReference(n) ? (n.typeParameters?.params ?? []) : [];
    return t.isTSLiteralType(tag) && t.isStringLiteral(tag.literal) ? tag.literal.value : null;
  };
  let keepsProps = false;
  const inReact = (n: t.TSType): t.TSType => {
    if (t.isTSIntersectionType(n)) {
      const whole = new Set(n.types.filter((x) => imported(x) === 'MotionHTMLAttributes').map(tagOf));
      const kept = n.types.filter((x) => imported(x) !== 'MotionProps' || !whole.has(tagOf(x)));
      if (kept.length < n.types.length) return kept.length === 1 ? inReact(kept[0]!) : { ...n, types: kept };
      return n;
    }
    const name = imported(n);
    const tag = tagOf(n);
    if (name === 'MotionHTMLAttributes' && tag) return motionType('HTMLMotionProps', unit, tag);
    if (name !== 'MotionProps') return n;
    keepsProps = true;
    return t.tsTypeReference((n as t.TSTypeReference).typeName);
  };
  const visit = (value: unknown, put: (n: t.TSType) => void): void => {
    if (!value || typeof value !== 'object' || value instanceof Map) return;
    if (Array.isArray(value)) return value.forEach((v, i) => visit(v, (n) => (value[i] = n)));
    const made = t.isNode(value) && t.isTSType(value) ? inReact(value) : null;
    if (made && made !== value) put(made);
    for (const [key, v] of Object.entries(made ?? value)) if (key !== 'loc' && key !== 'at') visit(v, (n) => ((made ?? value) as unknown as Record<string, unknown>)[key] = n);
  };
  visit([unit.types, unit.module, unit.contexts, unit.hooks, unit.components], () => undefined);
  unit.imports = unit.imports.filter((i) => !vue.includes(i) || (keepsProps && i.imported === 'MotionProps'));
}

/** Types that wrap a value the way the framework keeps it. In React the value stands alone. */
const WRAPPERS = new Set('Ref ShallowRef ComputedRef WritableComputedRef MaybeRef MaybeRefOrGetter UnwrapRef Reactive ShallowReactive ToRef Signal WritableSignal InputSignal InputSignalWithTransform ModelSignal OutputEmitterRef'.split(' '));
/** Other types of a framework, by React's. */
const TYPES: Record<string, string> = { VNode: 'ReactNode', VNodeChild: 'ReactNode', StyleValue: 'CSSProperties', CSSProperties: 'CSSProperties', Component: 'ElementType', ComponentType: 'ElementType', TemplateRef: 'ReactNode' };

export function types(unit: FormUnit): void {
  motionTypes(unit);
  typesOfValues(unit);
  const own = new Set([
    ...unit.imports.map((i) => i.local),
    ...unit.types.flatMap((s) => {
      const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
      return t.isTSTypeAliasDeclaration(d) || t.isTSInterfaceDeclaration(d) ? [d.id.name] : [];
    }),
  ]);
  const react = (name: string): t.Identifier => {
    if (!unit.imports.some((i) => i.from === 'react' && i.imported === name)) unit.imports.push({ from: 'react', imported: name, local: name, typeOnly: true });
    return t.identifier(name);
  };
  const inReact = (n: t.Node): t.TSType | null => {
    // `HTMLAttributes['class']` is how both name the type of a class
    if (t.isTSIndexedAccessType(n) && t.isTSLiteralType(n.indexType) && t.isStringLiteral(n.indexType.literal, { value: 'class' })) return t.tsUnionType([t.tsStringKeyword(), t.tsUndefinedKeyword()]);
    if (!t.isTSTypeReference(n) || !t.isIdentifier(n.typeName) || own.has(n.typeName.name)) return null;
    const { name } = n.typeName;
    const [inner] = n.typeParameters?.params ?? [];
    // the ref to a component holds what the component hands out
    if (name === 'InstanceType' && t.isTSTypeQuery(inner)) return t.tsTypeReference(react('ComponentRef'), t.tsTypeParameterInstantiation([inner]));
    if (WRAPPERS.has(name) && inner) return inReact(inner) ?? inner;
    if (name === 'Snippet') {
      const node = t.tsTypeReference(react('ReactNode'));
      if (!t.isTSTupleType(inner) || !inner.elementTypes.length) return node;
      const params = inner.elementTypes.map((x, i) => {
        const param = t.identifier(`value${i || ''}`);
        param.typeAnnotation = t.tsTypeAnnotation(t.isTSNamedTupleMember(x) ? x.elementType : x);
        return param;
      });
      return t.tsFunctionType(null, params, t.tsTypeAnnotation(node));
    }
    return Object.hasOwn(TYPES, name) ? t.tsTypeReference(react(TYPES[name]!)) : null;
  };
  const visit = (value: unknown, put: (n: t.Node) => void): void => {
    if (!value || typeof value !== 'object' || value instanceof Map) return;
    if (Array.isArray(value)) return value.forEach((v, i) => visit(v, (n) => (value[i] = n)));
    const made = 'type' in value ? inReact(value as t.Node) : null;
    if (made) put(made);
    for (const [key, v] of Object.entries(made ?? value)) if (key !== 'loc' && key !== 'at') visit(v, (n) => ((made ?? (value as t.Node)) as unknown as Record<string, unknown>)[key] = n);
  };
  visit([unit.types, unit.module, unit.contexts, unit.hooks, unit.components], () => undefined);
}

/** A file that goes beside the written one. */
export interface Beside {
  file: string;
  text: string;
}

/**
 * Style sheets written in the file become one beside it. A scoped one reaches only the elements this file writes: they get an
 * attribute that its selectors ask for, which is what the frameworks do themselves.
 */
export async function styles(unit: FormUnit, asked: Asked): Promise<Beside[]> {
  if (!unit.styles.length) return [];
  let name = baseName(unit);
  const scope = scopeOf(unit);
  if (unit.imports.some((i) => i.from === `./${name}.css`)) name += '.own';
  const sheets: string[] = [];
  for (const s of unit.styles) sheets.push((s.scoped ? await scopedSheet(s, unit, scope, asked) : s.css).trim());
  putScope(unit);
  unit.styles = [];
  unit.imports.push({ from: `./${name}.css`, imported: '', local: '', typeOnly: false });
  return [{ file: `${name}.css`, text: `${sheets.join('\n\n')}\n` }];
}

const baseName = (unit: FormUnit): string => unit.file.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');

/** Two files of one name in two folders have two sheets, so the name says what is in the sheet too. */
const scopeOf = (unit: FormUnit): string => `data-v-${baseName(unit).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${mark(unit.styles.map((s) => s.css).join(''))}`;

/**
 * Puts the attribute of a scoped style sheet on what it reaches. The frameworks do so without a word in the file, so a file
 * is only compared with what was written from it when both have it: an element that lost it would lose its styles.
 */
export function putScope(unit: FormUnit): void {
  if (unit.styles.some((s) => s.scoped)) for (const c of unit.components) scoped(c, scopeOf(unit), unit.source === 'vue');
}

/** Four letters and digits that come from a text and change with it. */
function mark(text: string): string {
  let n = 0;
  for (const c of text) n = (n * 31 + c.charCodeAt(0)) % 36 ** 4;
  return n.toString(36).padStart(4, '0');
}

/** The compilers are only loaded for a file that has such a sheet. */
async function scopedSheet(s: FormUnit['styles'][number], unit: FormUnit, scope: string, asked: Asked): Promise<string> {
  try {
    if (unit.source === 'vue') {
      const { compileStyle } = await import('@vue/compiler-sfc');
      const { code, errors } = compileStyle({ source: s.css, filename: unit.file, id: scope, scoped: true });
      if (errors.length) throw errors[0]!;
      return code;
    }
    const { scopedCss } = await import('./scoped-css.js');
    const { css, problems } = scopedCss(s.css, scope, unit.source === 'angular' ? 'angular' : 'svelte');
    for (const p of problems) asked.refuse('react-scoped-style', `The style sheet reaches only the elements of its component, and it asks for ${p}. That has no counterpart in a sheet of its own.`, s.at);
    return css;
  } catch (e) {
    asked.refuse('react-scoped-style', `The style sheet cannot be read: ${(e as Error).message}`, s.at);
    return '';
  }
}

/** `roots`: Vue's sheets reach the root of a component used here too, which puts the attribute on it with all else it is given. */
function scoped(c: FormComponent, scope: string, roots: boolean): void {
  walkComponent(c, {
    node(n) {
      if (n.kind === 'element') n.attrs.unshift({ name: scope, value: t.stringLiteral(''), at: n.at });
      if (n.kind === 'component' && roots) n.props.unshift({ name: scope, value: t.stringLiteral(''), at: n.at });
      if (n.kind === 'element' || (n.kind === 'component' && roots)) for (const e of n.events) if (e.after !== undefined) e.after += 1;
    },
  });
}
