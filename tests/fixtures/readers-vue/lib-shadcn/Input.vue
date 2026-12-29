<script setup lang="ts">
import { computed, type HTMLAttributes } from 'vue'
import { cn } from './utils'

const props = defineProps<{
  defaultValue?: string | number
  modelValue?: string | number
  class?: HTMLAttributes['class']
}>()
const emits = defineEmits<{ (e: 'update:modelValue', payload: string | number): void }>()
const modelValue = computed({
  get: () => props.modelValue ?? props.defaultValue ?? '',
  set: (value) => emits('update:modelValue', value),
})
</script>

<template>
  <input v-model="modelValue" data-slot="input" :class="cn('h-9 rounded-md border', props.class)">
</template>
