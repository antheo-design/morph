<script setup lang="ts">
import { provide, ref } from 'vue'
import Input from './Input.vue'
import { counterOf, fieldKey, twoCounters } from './parts'

const invalid = ref(false)
provide(fieldKey, { invalid, name: 'Mail' })
const { n, label, more } = counterOf(1)
const both = twoCounters(5)
</script>

<template>
  <div>
    <Input id="mail" />
    <button @click="invalid = !invalid">{{ invalid }}</button>
    <button @click="more">{{ n }} {{ label }}</button>
    <button @click="both.second.more()">{{ both.first.n.value + both.second.n.value }}</button>
  </div>
</template>
