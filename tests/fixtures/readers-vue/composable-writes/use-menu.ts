import { computed, reactive, ref, toRefs, watch } from 'vue'

export function useMenu(start = false) {
  const open = ref(start)
  const times = ref(0)
  watch(open, () => { times.value++ })
  const word = computed({ get: () => (open.value ? 'open' : 'shut'), set: (w: string) => { open.value = w === 'open' } })
  return { open, times, word, close: () => { open.value = false } }
}

export function useFlag(start: boolean) {
  const flag = ref(start)
  return flag
}

export function useCount(first = 1) {
  const count = ref(first)
  const add = (by = 1) => { count.value += by }
  return [count, add] as const
}

export function useFilter() {
  const state = reactive({ text: '', exact: false })
  const label = computed(() => `${state.text}${state.exact ? '!' : '?'}`)
  return { ...toRefs(state), label }
}
