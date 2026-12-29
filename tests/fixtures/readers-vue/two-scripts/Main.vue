<script lang="ts">
export interface Rate { code: string; per: number }
const RATES: Rate[] = [{ code: 'EUR', per: 1 }, { code: 'USD', per: 1.25 }]
export function convert(n: number, rate: Rate) {
  return Math.round(n * rate.per * 100) / 100
}
let made = 0
</script>

<script setup lang="ts">
import { ref } from 'vue'
const amount = ref(10)
const at = ref(0)
const own = ++made
</script>

<template>
  <button @click="amount++">more</button>
  <button @click="at = (at + 1) % RATES.length">{{ RATES[at].code }}</button>
  <output>{{ convert(amount, RATES[at]) }} {{ own > 0 }}</output>
</template>
