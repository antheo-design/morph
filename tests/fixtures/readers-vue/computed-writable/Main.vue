<script setup lang="ts">
import { computed, ref } from 'vue'
const all = ref([{ id: 1, on: true }, { id: 2, on: false }])
const every = computed({
  get: () => all.value.every((x) => x.on),
  set: (on) => { all.value = all.value.map((x) => ({ ...x, on })) },
})
const celsius = ref(20)
const fahrenheit = computed<number>({
  get() { return celsius.value * 1.8 + 32 },
  set(f) { celsius.value = Math.round((f - 32) / 1.8) },
})
</script>

<template>
  <div>
    <input type="checkbox" v-model="every">
    <button v-for="x in all" :key="x.id" @click="x.on = !x.on">{{ x.id }} {{ x.on }}</button>
    <button @click="fahrenheit += 9">{{ fahrenheit }}</button><b>{{ celsius }}</b>
  </div>
</template>
