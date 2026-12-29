<script setup lang="ts">
import { onBeforeMount, onBeforeUnmount, onBeforeUpdate, onMounted, onUnmounted, onUpdated, ref } from 'vue'
const props = defineProps<{ n: number }>()
const emit = defineEmits<{ log: [text: string] }>()
const el = ref<HTMLElement>()
onBeforeMount(() => emit('log', 'before mount'))
onMounted(() => emit('log', `mounted ${el.value?.textContent}`))
onUpdated(() => emit('log', `updated ${el.value?.textContent}`))
onBeforeUnmount(() => emit('log', `before unmount ${el.value?.textContent}`))
onUnmounted(() => emit('log', 'unmounted'))
</script>

<template><p ref="el">{{ props.n }}</p></template>
