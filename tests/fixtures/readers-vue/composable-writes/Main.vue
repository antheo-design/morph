<script setup lang="ts">
import { ref } from 'vue'
import { useCount, useFilter, useFlag, useMenu } from './use-menu'

const { open, times, word } = useMenu()
const other = useMenu(true)
const flag = useFlag(false)
const [count, add] = useCount(3)
const { text, exact, label } = useFilter()
const last = ref('')

function shut() {
  open.value = false
  last.value = `was ${open.value}`
}
const swap = () => {
  ;[open.value, flag.value] = [flag.value, open.value]
}
</script>

<template>
  <div>
    <button @click="open = !open">menu {{ open }} {{ times }}</button>
    <button @click="shut">shut {{ last }}</button>
    <button @click="word = 'open'">word {{ word }}</button>
    <button @click="other.open.value = !other.open.value">other {{ other.open.value }} {{ other.times.value }}</button>
    <button @click="flag = !flag">flag {{ flag }}</button>
    <button @click="swap">swap</button>
    <button @click="count++">count {{ count }}</button>
    <button @click="add(2)">add</button>
    <input v-model="text" />
    <input type="checkbox" v-model="exact" />
    <p>{{ label }}</p>
  </div>
</template>
