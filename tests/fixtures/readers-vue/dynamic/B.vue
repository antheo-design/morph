<script setup lang="ts">
defineProps<{ text: string }>()
</script>

<template><p>B {{ text }} <slot /></p></template>
