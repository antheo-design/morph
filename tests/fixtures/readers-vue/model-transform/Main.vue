<script setup lang="ts">
import { ref } from 'vue'
import Field from './Field.vue'
const a = ref('x')
const b = ref('y')
const n = ref(2)
</script>

<template>
  <div><Field v-model.upper="a" v-model:count="n" /><Field v-model="b" /><p>{{ a }} {{ b }} {{ n }}</p></div>
</template>
