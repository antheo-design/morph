<script setup lang="ts">
import { ref } from 'vue'
const n = ref(0)
</script>

<template>
  <button @click="n++">{{ n }}</button>
  <p v-if="n === 0">zero</p>
  <p v-else-if="n === 1" class="one">one</p>
  <template v-else-if="n < 4"><i>few</i><i>{{ n }}</i></template>
  <p v-else>many</p>
  <div v-show="n % 2" style="color: red" :style="{ display: 'flex', top: n + 'px' }">odd</div>
  <template v-if="n"><b>some</b></template>
  <input v-if="n < 3" key="a" placeholder="a"><input v-else key="b" placeholder="b">
</template>
