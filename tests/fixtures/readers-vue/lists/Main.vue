<script setup lang="ts">
import { computed, ref } from 'vue'
const n = ref(3)
const user = ref<Record<string, number>>({ a: 1, b: 2 })
const pairs = ref(new Map([['x', 1], ['y', 2]]))
const people = ref([{ id: 'p1', name: { first: 'Ada', last: 'L' }, tags: ['x'] }, { id: 'p2', name: { first: 'Bo', last: 'M' }, tags: [] as string[] }])
const shown = computed(() => people.value.slice(0, n.value))
const maybe = ref<string[] | null>(null)
</script>

<template>
  <div>
    <button @click="n = (n + 1) % 5">n</button>
    <button @click="user['k' + n] = n">key</button>
    <button @click="pairs.set('z' + n, n)">pair</button>
    <button @click="maybe = maybe ? null : ['m']">maybe</button>
    <button @click="people.reverse()">turn</button>
    <i v-for="i in n">{{ i }}</i>
    <i v-for="(i, at) in n" :key="i">{{ i }}{{ at }}</i>
    <b v-for="(value, key, index) in user" :key="key">{{ index }}{{ key }}{{ value }}</b>
    <b v-for="(value, key) in user">{{ key }}{{ value }}</b>
    <u v-for="value in user">{{ value }}</u>
    <u v-for="[key, value] in pairs" :key="key">{{ key }}{{ value }}</u>
    <s v-for="c in 'abc'">{{ c }}</s>
    <s v-for="m in maybe">{{ m }}</s>
    <p v-for="{ id, name: { first }, ...rest } in shown" :key="id">{{ first }} {{ rest.tags.length }}<em v-for="tag of rest.tags" :key="tag">{{ tag }}</em></p>
    <template v-for="({ id, name }, i) in people" :key="id"><hr v-if="i > 0"><span>{{ name.last }}</span></template>
  </div>
</template>
