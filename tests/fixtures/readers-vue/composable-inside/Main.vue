<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'

function useSteps(start: number) {
  const step = ref(start)
  const isLast = computed(() => step.value >= 3)
  const next = () => { if (!isLast.value) step.value++ }
  onMounted(() => { document.body.dataset.steps = 'on' })
  onUnmounted(() => { delete document.body.dataset.steps })
  return { step, isLast, next }
}

const useFlag = () => {
  const on = ref(false)
  return { on, flip: () => { on.value = !on.value } }
}

const { step, isLast, next } = useSteps(1)
const flag = useFlag()
</script>

<template>
  <button :disabled="isLast" @click="next">{{ step }}</button>
  <button @click="step = 1">again</button>
  <button :aria-pressed="flag.on.value" @click="flag.flip">flag</button>
</template>
