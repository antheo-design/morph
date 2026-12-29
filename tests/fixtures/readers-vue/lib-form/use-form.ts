import { computed, ref, type Ref } from 'vue'

type Rules<T> = { [K in keyof T]?: (value: T[K]) => string }

export function useForm<T extends Record<string, unknown>>(initial: T, rules: Rules<T>) {
  const values = ref({ ...initial }) as Ref<T>
  const touched = ref<Partial<Record<keyof T, boolean>>>({})
  const errors = computed(() => {
    const out: Partial<Record<keyof T, string>> = {}
    for (const key in rules) {
      const message = rules[key]?.(values.value[key])
      if (message) out[key] = message
    }
    return out
  })
  const isValid = computed(() => Object.keys(errors.value).length === 0)
  function reset() {
    values.value = { ...initial }
    touched.value = {}
  }
  function submit(done: (values: T) => void) {
    return () => {
      if (isValid.value) done(values.value)
    }
  }
  return { values, touched, errors, isValid, submit, reset }
}
