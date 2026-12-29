<script setup lang="ts">
import { reactive, ref } from 'vue'
const rows = ref([{ id: 1, tags: ['x'], at: { x: 1, y: 2 } }, { id: 2, tags: [], at: { x: 3, y: 4 } }])
const map = ref(new Map([['a', 1], ['b', 2]]))
const set = reactive(new Set(['p']))
const word = 'hey'
const size = ref(2)
</script>
<template>
  <button @click="rows.push({ id: rows.length + 1, tags: ['new'], at: { x: 0, y: 0 } })">add</button>
  <button @click="map.set('c', 3); set.add('q')">map</button>
  <button @click="map.delete('a')">less</button>
  <button @click="size++">size</button>
  <p v-for="({ id, tags: [first = 'none'], at: { x, ...rest } }, i) of rows" :key="id">{{ i }} {{ id }} {{ first }} {{ x }} {{ rest }}</p>
  <template v-for="r in rows" :key="r.id"><i>{{ r.id }}</i><b v-if="r.tags.length">{{ r.tags.length }}</b></template>
  <u v-for="[k, v] in map" :key="k">{{ k }}={{ v }}</u>
  <s v-for="x in set" :key="x">{{ x }}</s>
  <em v-for="(c, i) in word" :key="i">{{ c }}</em>
  <small v-for="n in size" :key="n" @click="size = n">{{ n }}</small>
  <span v-for="(v, k) in { a: 1, b: size }" :key="k">{{ k }}{{ v }}</span>
  <button v-for="(r, i) in rows" :key="r.id" @click="rows.splice(i, 1)">drop {{ r.id }}</button>
  <input v-for="r in rows" :key="r.id" v-model="r.at.x">
</template>
