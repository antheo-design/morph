<script setup lang="ts">
import { ref } from 'vue'
const away = ref(false)
const name = ref<string | null>(null)
</script>

<template>
  <a href="/a" :target="away && '_blank'" :rel="away ? 'noreferrer' : undefined" :title="name">go</a>
  <p :title="false" :aria-hidden="away" :data-on="away" :hidden="away">text</p>
  <button @click="away = !away">away</button>
  <button @click="name = name ? null : 'n'">name</button>
</template>
