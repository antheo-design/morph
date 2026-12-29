<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useSlots } from 'vue'

const props = defineProps<{ slides?: string[]; loop?: boolean; delay?: number }>()
const emit = defineEmits<{ (e: 'change', index: number): void }>()
const slots = useSlots()
const index = ref(0)
const direction = ref<1 | -1>(1)
const paused = ref(false)
const all = computed(() => props.slides ?? ['a', 'b', 'c'])
const canPrev = computed(() => props.loop || index.value > 0)
const canNext = computed(() => props.loop || index.value < all.value.length - 1)
let timer: ReturnType<typeof setInterval> | null = null
let startX = 0

const go = (to: number) => {
  const { length } = all.value
  const next = props.loop ? (to + length) % length : Math.min(Math.max(to, 0), length - 1)
  if (next === index.value) return
  direction.value = to > index.value ? 1 : -1
  index.value = next
  emit('change', next)
}
const onPointerdown = (e: PointerEvent) => { startX = e.clientX }
const onPointerup = (e: PointerEvent) => {
  const moved = e.clientX - startX
  if (Math.abs(moved) > 30) go(index.value + (moved < 0 ? 1 : -1))
}
onMounted(() => {
  if (props.delay) timer = setInterval(() => { if (!paused.value) go(index.value + 1) }, props.delay)
})
onUnmounted(() => { if (timer) clearInterval(timer) })
</script>

<template>
  <section aria-roledescription="carousel" :data-direction="direction" @mouseenter="paused = true" @mouseleave="paused = false" @pointerdown="onPointerdown" @pointerup="onPointerup">
    <button :disabled="!canPrev" aria-label="Previous" @click="go(index - 1)">&lt;</button>
    <div v-for="(slide, i) in all" v-show="i === index" :key="slide" role="group" :aria-label="`${i + 1} of ${all.length}`">
      <slot :slide="slide" :index="i">{{ slide }}</slot>
    </div>
    <button :disabled="!canNext" aria-label="Next" @click="go(index + 1)">&gt;</button>
    <div v-if="slots.footer"><slot name="footer" /></div>
    <span v-for="n in all.length" :key="n" :class="['dot', n - 1 === index && 'on']" tabindex="0" role="button" @click="go(n - 1)" />
  </section>
</template>
