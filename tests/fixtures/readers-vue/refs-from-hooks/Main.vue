<script setup lang="ts">
import { useFlag, useFlagged, useSelection } from './useSelection'

const { picked, last, all } = useSelection(['a'])
const shown = useFlag()
const flagged = useFlagged()

function add(name: string) {
  picked.value = [...picked.value, name]
}
function turn() {
  flagged.flag.value = !flagged.flag.value
}
</script>

<template>
  <section>
    <button v-for="name in ['b', 'c']" :key="name" @click="add(name)">{{ name }}</button>
    <label><input v-model="picked" type="checkbox" value="d" /> d</label>
    <p>{{ all }}, last {{ last }}</p>
    <button aria-label="show" @click="shown = !shown">{{ shown ? 'hide' : 'show' }}</button>
    <p v-if="shown">shown</p>
    <button aria-label="turn" @click="turn">{{ flagged.says.value }}</button>
  </section>
</template>
