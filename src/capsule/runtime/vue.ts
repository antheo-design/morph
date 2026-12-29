import { getCurrentInstance, inject, onBeforeUnmount, provide, toRaw, type InjectionKey } from 'vue';
import { enter, hookScope, leave, scopeOf, stand, type Instance, type Scope } from './store.js';

/** What instrumented Vue code imports (instrument/vue.ts writes the calls). */

const AROUND: InjectionKey<Instance> = Symbol('capsule');

export function component(name: string): Scope {
  const instance = enter(name, inject(AROUND, null));
  const self = getCurrentInstance();
  provide(AROUND, instance);
  instance.node = () => (self?.subTree?.el as Node | null | undefined) ?? null;
  stand(instance);
  onBeforeUnmount(() => leave(instance));
  return scopeOf(instance);
}

export const hook = hookScope;

/** Vue's proxies off: a value is packed as what it is. */
export const unwrap = (value: object): object => toRaw(value);

/** A ref, with the capsule told how to read and set it. */
export function held<T extends { value: unknown }>(scope: Scope, cell: string, ref: T): T {
  scope.cell(cell, () => ref.value, (value) => void (ref.value = value));
  return ref;
}

/** A reactive object: it is what it was made with, so there is nothing to set but its first value. */
export function object<T extends object>(scope: Scope, cell: string, value: T): T {
  scope.cell(cell, () => value);
  return value;
}
