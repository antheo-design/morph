<script setup lang="ts">
import { ref } from 'vue'
const any = ref<any>({ a: 1, b: [true, null] })
const kinds: any[] = [null, undefined, true, false, 0, 'text', [1, 2], { x: 'y' }, 1.5]
const at = ref(0)
const one = ref<number | null>(null)
</script>

<template>
  <div>
    <button @click="at = (at + 1) % kinds.length">next</button>
    <p>[{{ kinds[at] }}]</p>
    <p>{{ any }}</p>
    <p>{{ one }} and {{ at > 2 }} {{ at && 'x' }}</p>
    <p v-text="any.b"></p>
    <p>{{ [at, 'z'] }} {{ `${at}!` }}</p>
  </div>
</template>
