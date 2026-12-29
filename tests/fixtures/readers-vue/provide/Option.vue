<script setup lang="ts">
import { computed, inject } from 'vue'
import { groupKey } from './keys'
const props = defineProps<{ value: string }>()
const group = inject(groupKey)
const theme = inject('theme', 'light')
const on = computed(() => group?.value.value === props.value)
</script>

<template>
  <button :aria-pressed="on" :data-theme="theme" @click="group?.select(value)"><slot />{{ group?.name }}</button>
</template>
