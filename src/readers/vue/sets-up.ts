import * as t from '@babel/types';
import { inScope, unwrap } from '../../form/scope.js';
import { walkCode } from '../../form/walk.js';
import type { Files } from './files.js';
import { isFunc, isMember, keyOf, memberKey } from '../../form/live/tree.js';
import { VUE_PACKAGES, type VueNames } from './vue-names.js';

/**
 * What calling a function does while a component is set up. State, effects and contexts made in there belong to the
 * component, so a call like that is a step of its own in the form and never an ordinary value.
 */
export type SetsUp =
  | { is: 'no' }
  /** its code is in the files and makes state, effects or contexts */
  | { is: 'yes' }
  /** it may, and nothing here says what */
  | { is: 'maybe'; why: string }
  /** code of a package that has nothing to do with Vue by its name */
  | { is: 'package'; from: string };

const NO: SetsUp = { is: 'no' };
const YES: SetsUp = { is: 'yes' };

/** The functions that make refs, watchers and the like: a function that calls one itself is a composable. */
const MAKES = new Set(
  ('ref shallowRef customRef reactive shallowReactive computed watch watchEffect watchPostEffect watchSyncEffect onMounted onBeforeMount onUnmounted onBeforeUnmount onUpdated onBeforeUpdate onActivated ' +
    'onDeactivated onErrorCaptured onScopeDispose provide inject useId useTemplateRef useAttrs useSlots effectScope getCurrentInstance toRef toRefs').split(' '),
);

/** `useMouse`, `injectMenu`, `provideMenu`: how Vue code names what may only be called while a component is set up. */
export const SETS_UP_BY_NAME = /^(?:use|inject|provide)[A-Z]/;

/** Packages written for Vue whose names do not say so. */
const FOR_VUE = new Set(['pinia', 'reka-ui', 'motion-v', 'vee-validate', 'element-plus', 'naive-ui', 'vuetify', 'quasar', 'villus', 'swrv', '#imports', '#app']);
/** What the packages for Vue have beside composables: functions that only work something out. */
const ONLY_WORK_OUT = new Set('unrefElement toValue resolveUnref clamp rand noop hasOwn isDef isObject isIOS timestamp now promiseTimeout objectPick objectOmit objectEntries'.split(' '));
const isForVue = (from: string): boolean => /vue|nuxt/i.test(from) || [...FOR_VUE].some((x) => from === x || from.startsWith(`${x}/`));

export class SetUps {
  private readonly known = new Map<string, SetsUp>();
  /** the names being looked at, and the ones of them that something else was told by */
  private readonly open = new Set<string>();
  private readonly leaned = new Set<string>();

  constructor(private readonly files: Files, private readonly names: (file: string) => VueNames) {}

  /** What calling this name of a file does. */
  of(file: string, name: string): SetsUp {
    const key = `${file} ${name}`;
    const known = this.known.get(key);
    if (known) return known;
    if (this.open.has(key)) {
      // a function that calls itself, through others or not, is told by the rest of what it does
      this.leaned.add(key);
      return NO;
    }
    this.open.add(key);
    const found = this.look(file, name);
    this.open.delete(key);
    this.leaned.delete(key);
    // what was told while a function around it was still open may be more once that one is known
    if (!this.leaned.size || found.is === 'yes') this.known.set(key, found);
    return found;
  }

  /** Whether a function of a file makes state or effects of its own each time it is called. */
  setsUp(file: string, fn: t.Function): boolean {
    return (t.isBlockStatement(fn.body) || t.isExpression(fn.body)) && this.anyCall(fn, file);
  }

  /** Whether a function is a composable: it sets something up, or its name says where it may be called (`useRow(open)`, which only works with a ref it is given). */
  makes(file: string, fn: t.Function, name: string): boolean {
    return (SETS_UP_BY_NAME.test(name) && !this.isInSetup(file, fn)) || this.setsUp(file, fn);
  }

  /** A function of one component can use anything of it, so only what it does tells. */
  private isInSetup(file: string, fn: t.Function): boolean {
    return this.files.setup(file).some((x) => x === fn || (t.isVariableDeclaration(x) && x.declarations.some((d) => d.init && unwrap(d.init) === fn)));
  }

  /** The same for a call of any shape: `stores.useCart()` goes by its name. */
  call(file: string, node: t.CallExpression): SetsUp {
    const callee = unwrap(node.callee as t.Expression);
    if (t.isIdentifier(callee)) return this.of(file, callee.name);
    const key = isMember(callee) ? memberKey(callee) : null;
    return key !== null && SETS_UP_BY_NAME.test(key) ? { is: 'maybe', why: `${key} is found while the code runs, so what it sets up cannot be told.` } : NO;
  }

  private look(file: string, name: string): SetsUp {
    const found = this.files.find(file, name);
    if (!found) {
      const from = this.files.missing(file, name);
      if (SETS_UP_BY_NAME.test(name)) return { is: 'maybe', why: `The code of ${name} is not among the files, so what it sets up cannot be told.` };
      return from ? { is: 'package', from } : NO;
    }
    if (found.in === 'package') {
      const { from, imported } = found;
      if (VUE_PACKAGES.has(from) || (from.startsWith('@vueuse/') && ONLY_WORK_OUT.has(imported))) return NO;
      if (!SETS_UP_BY_NAME.test(name) && !SETS_UP_BY_NAME.test(imported) && !isForVue(from)) return { is: 'package', from };
      return { is: 'maybe', why: `${name} comes from ${from}, whose code is not here, so what it sets up and which of its results are refs cannot be told.` };
    }
    if ('component' in found) return NO;
    const { file: where, node } = 'part' in found ? found.part : found.declared;
    const fn = t.isVariableDeclarator(node) ? (node.init ? unwrap(node.init) : null) : node;
    if (t.isFunctionDeclaration(fn) || isFunc(fn)) return !('part' in found) && this.makes(where, fn, name) ? YES : NO;
    return t.isVariableDeclarator(node) && fn ? this.made(name, fn, where, keyIn(node.id, name)) : NO;
  }

  /** A function that is no function in the code: `const useCart = defineStore(…)`, `const [useMenu, provideMenu] = createContext()`. */
  private made(name: string, by: t.Node, file: string, key: string | null): SetsUp {
    if (t.isIdentifier(by)) {
      const other = this.of(file, by.name);
      return other.is === 'yes' ? { is: 'maybe', why: `${name} is another name for ${by.name}; call ${by.name} by its own.` } : other;
    }
    if (SETS_UP_BY_NAME.test(name) || this.givesMakers(by, file, [], new Set(), key)) {
      return { is: 'maybe', why: `${name} is made by other code, so what it sets up and which of its results are refs cannot be told.` };
    }
    const maker = t.isCallExpression(by) && t.isIdentifier(by.callee) ? this.files.find(file, by.callee.name) : null;
    return maker?.in === 'package' && !VUE_PACKAGES.has(maker.from) ? { is: 'package', from: maker.from } : NO;
  }

  /**
   * Whether this value is, or holds, a function that sets something up. `body`: the statements its names are declared in.
   * `key`: only what it holds there matters.
   */
  private givesMakers(value: t.Node | null | undefined, file: string, body: readonly t.Statement[], seen: Set<t.Node>, key: string | null = null): boolean {
    const node = value && unwrap(value as t.Expression);
    if (!node || seen.has(node)) return false;
    seen.add(node);
    const any = (nodes: readonly (t.Node | null | undefined)[]): boolean => nodes.some((n) => this.givesMakers(n, file, body, seen, key));
    const held = (nodes: readonly (t.Node | null | undefined)[]): boolean => nodes.some((n) => this.givesMakers(n, file, body, seen));
    if (t.isFunctionDeclaration(node) || isFunc(node)) return this.anyCall(node, file);
    if (t.isIdentifier(node)) {
      const local = localOf(node.name, body);
      return local ? any([local]) : this.of(file, node.name).is === 'yes';
    }
    if (t.isObjectExpression(node)) {
      const spreads = node.properties.map((p) => (t.isSpreadElement(p) ? p.argument : null));
      return any(spreads) || held(node.properties.map((p) => (t.isObjectProperty(p) && (key === null || keyOf(p) === key) ? p.value : null)));
    }
    if (t.isArrayExpression(node)) return held(key === null ? node.elements : [node.elements[Number(key)]]);
    if (t.isConditionalExpression(node)) return any([node.consequent, node.alternate]);
    if (t.isLogicalExpression(node)) return any([node.left, node.right]);
    if (!t.isCallExpression(node)) return false;
    if (held(node.arguments.filter(isFunc))) return true;
    const maker = t.isIdentifier(node.callee) && !localOf(node.callee.name, body) ? this.files.find(file, node.callee.name) : null;
    // `createContext()` of a package gives such functions, `useFullscreen()` gives ones for handlers
    if (maker?.in === 'package') return !VUE_PACKAGES.has(maker.from) && isForVue(maker.from) && !SETS_UP_BY_NAME.test(maker.imported);
    if (maker?.in !== 'files' || !('declared' in maker)) return false;
    const { node: declared, file: where } = maker.declared;
    const fn = t.isVariableDeclarator(declared) ? declared.init && unwrap(declared.init) : declared;
    if (!t.isFunctionDeclaration(fn) && !isFunc(fn)) return false;
    const inner = t.isBlockStatement(fn.body) ? fn.body.body : [];
    return (t.isBlockStatement(fn.body) ? returned(fn.body) : [fn.body]).some((x) => this.givesMakers(x, where, inner, seen, key));
  }

  /** Whether a call that runs when this code does sets something up. */
  private anyCall(code: t.Node, file: string): boolean {
    const names = this.names(file);
    let found = false;
    walkCode(code, {
      enter: (n, { scope }) => {
        if (found || (n !== code && t.isFunction(n))) return false;
        if (!t.isCallExpression(n) || (t.isIdentifier(n.callee) && inScope(scope, n.callee.name))) return undefined;
        const vue = names.of(n.callee);
        const { is } = vue === null ? this.call(file, n) : MAKES.has(vue) ? YES : NO;
        found = is === 'yes' || is === 'maybe';
        return undefined;
      },
    });
    return found;
  }
}

/** What a name stands for among these statements: a function, or the value it is given. */
function localOf(name: string, body: readonly t.Statement[]): t.Node | null {
  for (const x of body) {
    if (t.isFunctionDeclaration(x) && x.id?.name === name) return x;
    const d = t.isVariableDeclaration(x) ? x.declarations.find((y) => t.isIdentifier(y.id, { name })) : null;
    if (d) return d.init ?? d.id;
  }
  return null;
}

/** Under which key a pattern takes a name out of a value; null for the whole, a rest and deeper places. */
function keyIn(target: t.Node, name: string): string | null {
  const is = (n: t.Node | null): boolean => t.isIdentifier(t.isAssignmentPattern(n) ? n.left : n, { name });
  if (t.isArrayPattern(target)) {
    const at = target.elements.findIndex(is);
    return at < 0 ? null : String(at);
  }
  const p = t.isObjectPattern(target) ? target.properties.find((x): x is t.ObjectProperty => t.isObjectProperty(x) && is(x.value)) : null;
  return p ? keyOf(p) : null;
}

/** What a function gives back, wherever it does so. */
function returned(body: t.BlockStatement): t.Expression[] {
  const out: t.Expression[] = [];
  walkCode(body, {
    enter(n) {
      if (t.isFunction(n)) return false;
      if (t.isReturnStatement(n) && n.argument) out.push(n.argument);
      return undefined;
    },
  });
  return out;
}
