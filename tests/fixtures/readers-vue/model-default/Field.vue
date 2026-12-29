<script setup lang="ts">
const model = defineModel<string>({ default: '' })
const open = defineModel<boolean>('open')
const size = defineModel<number>('size', { default: 1 })
</script>

<template>
  <label><input v-model="model"><b>{{ model.length }}</b></label>
  <button @click="open = !open">{{ open ? 'open' : 'shut' }}</button>
  <button @click="size += 1">{{ size }}</button>
</template>
