import { computed, onMounted, onUnmounted, readonly, ref, toValue, unref, watch, type MaybeRef, type MaybeRefOrGetter, type Ref } from 'vue'
export interface CounterOptions { min?: number; max?: MaybeRefOrGetter<number> }
export function useCounter(initial: MaybeRef<number> = 0, options: CounterOptions = {}) {
  const count = ref(unref(initial))
  const { min = 0, max = 100 } = options
  const inc = (by = 1) => { count.value = Math.min(toValue(max), count.value + by) }
  const dec = (by = 1) => { count.value = Math.max(min, count.value - by) }
  return { count: readonly(count), inc, dec, atMax: computed(() => count.value >= toValue(max)) }
}
export function useEvent<K extends keyof WindowEventMap>(name: K, handler: (e: WindowEventMap[K]) => void) {
  onMounted(() => window.addEventListener(name, handler))
  onUnmounted(() => window.removeEventListener(name, handler))
}
export function usePrevious<T>(source: Ref<T>) {
  const before = ref<T>()
  watch(source, (_, old) => { before.value = old })
  return before as Ref<T | undefined>
}
