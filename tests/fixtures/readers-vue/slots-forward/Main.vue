<script setup lang="ts">
import { ref } from 'vue'
import Outer from './Outer.vue'
const n = ref(0)
</script>

<template>
  <Outer @click="n++"><template #title>T {{ n }}</template><p>body</p><p>{{ n }}</p></Outer>
</template>
