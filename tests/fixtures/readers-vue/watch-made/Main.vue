<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
interface Row { id: number; done: boolean; text: string }
const form = reactive({ name: 'a', size: 1 })
const rows = ref<Row[]>([{ id: 1, done: false, text: 'x' }, { id: 2, done: true, text: 'y' }])
const a = ref(1)
const b = ref(2)
const log = ref<string[]>([])
const say = (s: string) => { log.value = [...log.value, s] }
watch(() => ({ ...form }), (now, before) => say(`form ${now.name}${now.size} was ${before.name}${before.size}`))
watch(() => [a.value, b.value], ([x, y], [px, py]) => say(`pair ${x} ${y} was ${px} ${py}`))
watch(() => rows.value.filter((r) => r.done), (now) => say(`done ${now.length}`))
watch([a, () => b.value * 2], ([x], [old]) => say(`list ${x} ${old}`), { immediate: true })
const open = computed(() => rows.value.filter((r) => !r.done))
watch(open, (now, before) => say(`open ${now.length} ${before.length}`))
</script>
<template>
  <input v-model="form.name">
  <button id="a" @click="a++">{{ a }}</button>
  <button id="b" @click="b++">{{ b }}</button>
  <button v-for="r in rows" :key="r.id" @click="r.done = !r.done">{{ r.text }} {{ r.done }}</button>
  <button id="add" @click="rows.push({ id: rows.length + 1, done: true, text: 'z' })">add</button>
  <p v-for="(l, i) in log" :key="i">{{ l }}</p>
</template>
