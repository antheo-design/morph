<script setup lang="ts">
import { ref } from 'vue'
const on = ref(true)
</script>

<template>
  <p>
    one   two
    <b>three</b> <i>four</i>
    <b>five</b>
    <i>six</i>{{ on }}
    {{ on }}
  </p>
  <pre>
  kept   as
    written {{ on }}
</pre>
  <textarea>
 first
 second</textarea>
  <p>a<!-- a comment --> b</p>
  <p> <span v-if="on">x</span> <span v-if="!on">y</span> </p>
  <button @click="on = !on"> go&nbsp;on &amp; on </button>
</template>
