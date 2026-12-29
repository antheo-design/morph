<script setup lang="ts">
import { ref } from 'vue'
import Picker from './Picker.vue'
import Rows from './Rows.vue'
const picked = ref<string[]>(['b'])
const resets = ref(0)
</script>

<template>
  <div>
    <Picker />
    <Picker v-model="picked" />
    <p>{{ picked.join() }}</p>
    <Rows @reset="resets += 1" />
    <button @click="picked = []">clear {{ resets }}</button>
  </div>
</template>
