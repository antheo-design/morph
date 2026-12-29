import { computed, ref, watch } from 'vue'

export function useProxiedModel(props: { modelValue: number | string }, emit: (event: 'update:modelValue', value: number | string) => void) {
  const inner = ref(props.modelValue)
  watch(() => props.modelValue, (next) => { inner.value = next })
  return computed({
    get: () => inner.value,
    set: (value) => {
      inner.value = value
      emit('update:modelValue', value)
    },
  })
}
