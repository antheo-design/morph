import { createInjectionState } from '@vueuse/core'
import { computed, ref } from 'vue'

interface Options {
  size: number
  loop?: boolean
}

const [useProvideCarousel, useInjectCarousel] = createInjectionState(({ size, loop }: Options, moved: (at: number) => void) => {
  const at = ref(0)
  const canNext = computed(() => loop || at.value < size - 1)
  function next() {
    at.value = (at.value + 1) % size
    moved(at.value)
  }
  return { at, canNext, next }
})

function useCarousel() {
  const state = useInjectCarousel()
  if (!state) throw new Error('useCarousel must be used within a <Carousel />')
  return state
}

export { useCarousel, useProvideCarousel }
