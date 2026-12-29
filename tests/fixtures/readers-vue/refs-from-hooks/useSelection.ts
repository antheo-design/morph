import { computed, ref, watch, type Ref } from 'vue'

export function useSelection(first: string[]) {
  const picked = ref(first)
  const last = ref('none')
  const all = computed(() => picked.value.join(', '))
  watch(picked, (now) => {
    last.value = now.at(-1) ?? 'none'
  })
  return { picked, last, all }
}

/** A result that is a ref itself. */
export function useFlag(first = false): Ref<boolean> {
  const flag = ref(first)
  return flag
}

/** Hands on what another one gives. */
export function useFlagged() {
  const flag = useFlag(true)
  const says = computed(() => (flag.value ? 'yes' : 'no'))
  return { flag, says }
}
