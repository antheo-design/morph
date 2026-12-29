import { computed, inject, ref, type InjectionKey, type Ref } from 'vue'

export interface Field {
  invalid: Ref<boolean>
  name: string
}
export const fieldKey: InjectionKey<Field | null> = Symbol('Field')

/** Ends in several ways once everything is set up. */
export function injectField(fallback?: Field | null) {
  const field = inject(fieldKey, null)
  if (field) return field
  if (fallback) {
    return fallback
  }
  if (fallback === null) return null
  throw new Error(`${fieldKey.toString()} is missing`)
}

/** Sets up state although nothing in its name says so. */
export const counterOf = (start: number) => {
  const n = ref(start)
  const label = computed(() => `${n.value} so far`)
  return { n, label, more: () => { n.value++ } }
}
export const twoCounters = (start: number) => {
  const first = counterOf(start)
  const second = counterOf(start + 10)
  return { first, second }
}
