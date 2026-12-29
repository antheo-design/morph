<script setup lang="ts">
import { ref } from 'vue'
import Card from './Card.vue'
const n = ref(0)
</script>

<template>
  <div>
    <Card title="One" class="wide" :class="{ hot: n > 1 }" :style="{ color: n ? 'blue' : 'green' }" tabindex="0" @click="n++">text {{ n }}</Card>
    <Card title="Two" data-x="1" />
  </div>
</template>
