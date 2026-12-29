<script setup lang="ts">
import { computed, watch } from 'vue'
const { step = 2, start: from = 1, title, list = [] } = defineProps<{ step?: number; start?: number; title: string; list?: string[] }>()
const emit = defineEmits<{ moved: [by: number, all?: string[]] }>()
const next = computed(() => from + step)
watch(() => step, (now, before) => emit('moved', now - before), { immediate: false })
const go = () => emit('moved', step, list)
</script>

<template>
  <button :title @click="go">{{ from }} to {{ next }}</button>
</template>
