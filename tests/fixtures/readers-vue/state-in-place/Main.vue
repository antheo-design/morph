<script setup lang="ts">
import { computed, reactive, ref, shallowRef } from 'vue'
interface Row { id: number; name: string; tags: string[]; at: { x: number } }
const rows = ref<Row[]>([{ id: 1, name: 'one', tags: [], at: { x: 0 } }, { id: 2, name: 'two', tags: ['t'], at: { x: 5 } }])
const marks = ref(new Set<number>())
const seen = ref(new Map<string, number>())
const box = shallowRef({ n: 1 })
const total = computed(() => rows.value.reduce((n, r) => n + r.at.x, 0))
let next = 3
function add() {
  rows.value.push({ id: next++, name: 'new', tags: [], at: { x: next } })
  if (rows.value.length > 4) rows.value.splice(0, 2)
}
function touch(row: Row) {
  row.at.x += 2
  row.tags.push('x' + row.tags.length)
  if (marks.value.has(row.id)) marks.value.delete(row.id)
  else marks.value.add(row.id)
  seen.value.set(row.name, (seen.value.get(row.name) ?? 0) + 1)
}
function swap() {
  const [a, b] = rows.value
  rows.value[0] = b
  rows.value[1] = a
  rows.value.reverse()
  box.value = { n: box.value.n + 1 }
}
const flags = reactive<Record<string, boolean>>({})
</script>

<template>
  <div>
    <button @click="add">add</button>
    <button @click="swap">swap {{ box.n }}</button>
    <button @click="flags.on = !flags.on">flag {{ flags.on }}</button>
    <ul>
      <li v-for="row in rows" :key="row.id" :class="{ marked: marks.has(row.id) }" @click="touch(row)">{{ row.name }} {{ row.at.x }} {{ row.tags.join() }}</li>
    </ul>
    <p>{{ total }} {{ marks.size }} {{ [...seen.entries()].flat().join() }}</p>
  </div>
</template>
