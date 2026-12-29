<script setup lang="ts">
import { ref } from 'vue'
const input = ref<HTMLInputElement | null>(null)
const times = ref(0)
function focus() {
  times.value++
  input.value?.focus()
}
defineExpose({ focus, times, reset: () => { times.value = 0 } })
</script>

<template>
  <label>{{ times }} <input ref="input"></label>
</template>
