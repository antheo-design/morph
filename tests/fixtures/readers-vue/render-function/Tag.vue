<script setup lang="ts">
defineProps<{ value: string }>()
</script>

<template><button :data-value="value"><slot /></button></template>
