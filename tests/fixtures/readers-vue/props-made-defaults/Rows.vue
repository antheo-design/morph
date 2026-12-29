<script setup lang="ts">
import { ref, watch } from 'vue'
const SIZE = 'md'
const { options = ['x', 'y'], made = [1, 2, 3].reduce((a, b) => a + b, 0), size = SIZE } = defineProps<{ options?: string[]; made?: number; size?: string }>()
const emit = defineEmits<{ reset: [] }>()
const chosen = ref(0)
watch(() => options, () => {
  chosen.value = 0
  emit('reset')
})
</script>

<template><button :class="size" @click="chosen += 1">{{ options[chosen % 2] }} {{ made }}</button></template>
