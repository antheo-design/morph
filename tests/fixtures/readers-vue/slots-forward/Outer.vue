<script setup lang="ts">
import Panel from './Panel.vue'
</script>

<template>
  <Panel><template #head><h5><slot name="title" /></h5></template><slot /></Panel>
</template>
