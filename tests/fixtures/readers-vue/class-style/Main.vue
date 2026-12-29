<script setup lang="ts">
import { computed, ref } from 'vue'
const n = ref(0)
const names = ref(['one', 'two'])
const look = computed(() => ({ color: n.value ? 'blue' : 'red', fontSize: `${10 + n.value}px` }))
const base = 'a b'
</script>

<template>
  <div>
    <button :class="['x', n > 1 ? 'big' : 'small', { odd: n % 2, even: !(n % 2) }, names]" @click="n++">{{ n }}</button>
    <p class="fixed" :class="base">p</p>
    <p class="fixed two" :class="{ 'is-on': n > 2, [base]: n > 1 }">p</p>
    <p :class="n > 2 && 'late'">p</p>
    <p style="margin: 0; color: green" :style="look">p</p>
    <p :style="[look, { color: 'black' }, n > 1 ? { opacity: 0.5 } : null]">p</p>
    <p :style="`width: ${n}px; background: url('a;b.png')`">p</p>
    <p :style="{ '--n': n, 'line-height': 1.5, zIndex: n }">p</p>
    <p :style="{ display: n > 1 ? 'none' : null, width: n + '%' }">p</p>
  </div>
</template>
