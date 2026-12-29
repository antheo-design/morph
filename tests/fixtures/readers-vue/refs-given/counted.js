import { computed, onMounted, toValue } from 'vue'

/** Without types: what callers give says which of these are refs. */
export function useCounted(total, options) {
  const left = computed(() => total.value - toValue(options.used))
  onMounted(() => {
    total.value += options.extra
  })
  return left
}
