<script setup lang="ts">
import { ref } from 'vue'
const n = ref(0)
const m = ref(0)
const html = ref('<b>bold</b> &amp; <i>thin</i>')
</script>

<template>
  <div>
    <button @click="n++">n</button><button @click="m++">m</button>
    <p v-once>first {{ n }}</p>
    <p v-memo="[m]">memo {{ n }} {{ m }}</p>
    <div v-html="html"></div>
    <p v-text="`${n}<b>`"></p>
    <span v-pre>{{ n }} <b :x="y">raw</b></span>
    <p v-cloak>{{ n }}</p>
    <input :key="m" placeholder="new each m">
  </div>
</template>
