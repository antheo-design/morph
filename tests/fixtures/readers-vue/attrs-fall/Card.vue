<script setup lang="ts">
defineProps<{ title: string }>()
</script>

<template>
  <article class="card" style="padding: 4px; color: red"><h4>{{ title }}</h4><slot /></article>
</template>
