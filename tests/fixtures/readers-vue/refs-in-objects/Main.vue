<script setup lang="ts">
import { computed, reactive, readonly, ref } from 'vue'
const n = ref(1)
const box = reactive({ n })
const row = { n, label: 'plain' }
const all = ref([7, 8])
const seen = readonly(n)
const first = computed(() => all.value[0])
</script>
<template>
  <button @click="n++">{{ n }} {{ box.n }} {{ seen }}</button>
  <button @click="box.n += 10">{{ row.n.value }} {{ row.label }}</button>
  <button @click="box.n = 2">{{ first }}</button>
  <p>{{ all }}</p>
</template>
