<script setup lang="ts">
const props = defineProps<{ modelValue: boolean; label?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()
</script>

<template>
  <button role="switch" :aria-checked="modelValue" @click="emit('update:modelValue', !props.modelValue)">
    <slot>{{ label }}</slot>
  </button>
</template>
