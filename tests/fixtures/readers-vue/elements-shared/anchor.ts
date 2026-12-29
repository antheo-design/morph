import { computed, onMounted, provide, ref, watch, type InjectionKey, type Ref } from 'vue'

export interface Anchor {
  /** followed: a computed looks at it */
  anchor: Ref<HTMLElement | null>
  /** only used when something happens */
  input: Ref<HTMLInputElement | null>
}

export const anchorKey: InjectionKey<Anchor> = Symbol('anchor')

export function provideAnchor() {
  const anchor = ref<HTMLElement | null>(null)
  const input = ref<HTMLInputElement | null>(null)
  provide(anchorKey, { anchor, input })
  return { anchor, input }
}

export function useTagOf(el: Ref<HTMLElement | null>) {
  return computed(() => el.value?.tagName.toLowerCase() ?? 'nothing')
}

export function useFocusOnce(el: Ref<HTMLInputElement | null>) {
  onMounted(() => el.value?.focus())
}

export function useSeen(el: Ref<HTMLElement | null>) {
  const seen = ref<string[]>([])
  watch(el, (now, before) => {
    seen.value = [...seen.value, `${before?.id ?? '-'} to ${now?.id ?? '-'}`]
  })
  return seen
}
