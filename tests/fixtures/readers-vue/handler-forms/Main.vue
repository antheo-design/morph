<script setup lang="ts">
import { ref } from 'vue'
const n = ref(0); const on = ref(false); const log = ref('')
const does = { up() { n.value++ }, down: () => { n.value-- } }
const table: Record<string, () => void> = { a: () => { log.value += 'a' }, b: () => { log.value += 'b' } }
function add(by: number, e?: Event) { n.value += by; log.value += e ? e.type : '-' }
const make = (x: number) => () => add(x)
</script>
<template>
  <button @click="does.up">{{ n }}</button>
  <button @click="does.down()">down</button>
  <button @click="on ? add(1) : add(2, $event)">{{ log }}</button>
  <button @click="n++, on = !on">{{ on }}</button>
  <button @click="table[on ? 'a' : 'b']()">table</button>
  <button @click="table[on ? 'a' : 'b']">table two</button>
  <button @click="async () => { await null; add(5) }">later</button>
  <button @click="(e) => { const n = 3; add(n, e) }">own n</button>
  <button @click="make(4)()">made</button>
  <button @click.left="add(7)" @click.right="add(100)">left</button>
  <button @click="on && add(9)">if on</button>
</template>
