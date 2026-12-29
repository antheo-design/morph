<script setup lang="ts">
import { ref } from 'vue'
import Count from './Count.vue'
const signup = ref(false)
const step = ref(0)
</script>

<template>
  <form v-if="signup"><label>Email <input name="email"></label></form>
  <form v-else><label>User <input name="user"></label></form>
  <Count v-if="step === 0" label="A" />
  <Count v-else-if="step === 1" label="B" />
  <p v-else>end</p>
  <button @click="signup = !signup">switch</button>
  <button @click="step = (step + 1) % 3">next</button>
</template>
