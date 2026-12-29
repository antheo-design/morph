<script setup lang="ts">
import { ref } from 'vue'
import { useCounter, useEvent, usePrevious } from './use-counter'
const props = defineProps<{ most: number }>()
const { count, inc, dec, atMax } = useCounter(2, { max: () => props.most })
const other = useCounter()
const word = ref('a')
const before = usePrevious(word)
const keys = ref(0)
useEvent('keydown', () => { keys.value++ })
</script>

<template>
  <div>
    <button @click="inc()">+</button><button @click="dec(2)">-</button><b :class="{ full: atMax }">{{ count }}</b>
    <button @click="other.inc(5)">{{ other.count }}</button>
    <button @click="word += 'b'">{{ word }} {{ before }}</button><i>{{ keys }}</i>
  </div>
</template>
