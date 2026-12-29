<script setup lang="ts">
import { ref } from 'vue'
defineProps<{ label: string }>()
const n = ref(0)
</script>

<template><button @click="n++">{{ label }}{{ n }}</button></template>
