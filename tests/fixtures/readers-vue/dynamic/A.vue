<script setup lang="ts">
import { ref } from 'vue'
defineProps<{ text: string }>()
const n = ref(0)
</script>

<template><button @click="n++">A {{ text }} {{ n }}</button></template>
