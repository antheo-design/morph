import { watch, type Ref } from 'vue'

export interface Panel {
  open: Ref<boolean>
  height?: number
}

/** Writes a ref in the object it is given. */
export function useDisclosure(panel: Panel) {
  const close = () => {
    panel.open.value = false
  }
  const toggle = () => {
    panel.open.value = !panel.open.value
  }
  return { close, toggle }
}

/** Writes refs a pattern takes out of what it is given. */
export function useStepper({ count, max = 3 }: { count: Ref<number>; max?: number }) {
  function next() {
    if (count.value < max) count.value++
  }
  return next
}

/** Writes the ref it is given, and hands it on to one that writes it too. */
export function useReset(text: Ref<string>, first = '') {
  useTrim(text)
  return () => {
    text.value = first
  }
}

function useTrim(text: Ref<string>) {
  watch(text, (now) => {
    if (now.startsWith(' ')) text.value = now.trimStart()
  })
}
