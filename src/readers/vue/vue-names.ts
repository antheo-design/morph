import * as t from '@babel/types';
import { childrenOf, declaredIn, namesOf } from '../../form/scope.js';
import type { Meaning } from '../../form/live/meaning.js';
import { isMember, memberKey } from '../../form/live/tree.js';

/** What exists in `<script setup>` without an import. */
export const MACROS: ReadonlySet<string> = new Set(['defineProps', 'defineEmits', 'defineModel', 'defineSlots', 'defineExpose', 'defineOptions', 'withDefaults']);

/** The packages a component gets Vue's functions from. */
export const VUE_PACKAGES: ReadonlySet<string> = new Set(['vue', '@vue/runtime-core', '@vue/reactivity', '@vue/runtime-dom']);
/** Stands before the name of a function of Vue in code this reader writes itself; no import can have such a name. */
export const VUE_NAME = 'vue.';

/** Vue's functions that tools such as Nuxt put into a file by themselves when it uses one without an import. */
const BY_THEMSELVES: ReadonlySet<string> = new Set(
  ('ref shallowRef customRef triggerRef reactive shallowReactive readonly shallowReadonly computed toRef toRefs toValue unref isRef isReactive isReadonly isProxy toRaw markRaw watch watchEffect watchPostEffect ' +
    'watchSyncEffect onMounted onBeforeMount onUnmounted onBeforeUnmount onUpdated onBeforeUpdate onActivated onDeactivated onErrorCaptured onScopeDispose provide inject hasInjectionContext nextTick useId ' +
    'useTemplateRef useAttrs useSlots useModel effectScope getCurrentScope getCurrentInstance defineComponent defineAsyncComponent h').split(' '),
);

/** The functions of Vue a file calls without importing them, when nothing anywhere in the file has such a name. */
export function notImported(statements: t.Statement[]): Set<string> {
  const called = new Set<string>();
  const named = new Set<string>();
  const visit = (n: t.Node): void => {
    if (t.isCallExpression(n) && t.isIdentifier(n.callee) && BY_THEMSELVES.has(n.callee.name)) called.add(n.callee.name);
    if (t.isImportSpecifier(n) || t.isImportDefaultSpecifier(n) || t.isImportNamespaceSpecifier(n)) named.add(n.local.name);
    if (t.isVariableDeclarator(n)) namesOf(n.id).forEach((name) => named.add(name));
    if (t.isFunction(n)) n.params.forEach((p) => namesOf(p).forEach((name) => named.add(name)));
    if ((t.isFunctionDeclaration(n) || t.isFunctionExpression(n) || t.isClass(n)) && n.id) named.add(n.id.name);
    childrenOf(n).forEach(visit);
  };
  statements.forEach(visit);
  return new Set([...called].filter((name) => !named.has(name)));
}

/** Which names of a file are Vue's (`ref`, `import { ref as state }`, `Vue.ref`), and which are the file's own. */
export class VueNames {
  private readonly vue = new Map<string, string>();
  private readonly spaces = new Set<string>();
  /** names at the top of the file that the form keeps: imports of other packages, functions, constants */
  readonly declared = new Set<string>();

  /** `free`: what the file takes from Vue without an import (`notImported`) */
  constructor(statements: t.Statement[], private readonly macros = false, free: Iterable<string> = []) {
    for (const name of free) this.vue.set(name, name);
    for (const s of statements) {
      if (t.isImportDeclaration(s)) {
        for (const spec of s.specifiers) {
          if (!VUE_PACKAGES.has(s.source.value)) this.declared.add(spec.local.name);
          else if (t.isImportSpecifier(spec)) this.vue.set(spec.local.name, t.isIdentifier(spec.imported) ? spec.imported.name : spec.imported.value);
          else this.spaces.add(spec.local.name);
        }
      } else for (const name of declaredIn([s])) this.declared.add(name);
    }
  }

  /** The function of Vue a callee names, or null. */
  of(callee: t.Node): string | null {
    if (t.isIdentifier(callee) && callee.name.startsWith(VUE_NAME)) return callee.name.slice(VUE_NAME.length);
    if (t.isIdentifier(callee)) return this.vue.get(callee.name) ?? (this.macros && MACROS.has(callee.name) ? callee.name : null);
    if (isMember(callee) && t.isIdentifier(callee.object) && this.spaces.has(callee.object.name)) return memberKey(callee);
    return null;
  }

  meaning(name: string): Meaning | null {
    if (name.startsWith(VUE_NAME)) return { is: 'api', name: name.slice(VUE_NAME.length) };
    const vue = this.vue.get(name);
    if (vue) return { is: 'api', name: vue };
    return this.declared.has(name) ? { is: 'plain', name } : null;
  }
}
