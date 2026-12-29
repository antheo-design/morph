<script setup lang="ts">
import { ref } from 'vue'
import Field from './Field.vue'
import Guard from './Guard.vue'
const n = ref(0)
</script>

<template>
  <div>
    <Field class="q" label="Name" title="t" />
    <Guard class="q" style="color: red" @click="n += 1">{{ n }}</Guard>
  </div>
</template>
