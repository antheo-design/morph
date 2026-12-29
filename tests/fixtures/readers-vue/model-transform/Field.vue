<script setup lang="ts">
const [model, modifiers] = defineModel<string, 'upper'>({
  set(value) {
    return modifiers.upper ? value.toUpperCase() : value
  },
})
const [count] = defineModel<number>('count', { default: 0, get: (n) => n * 10, set: (n) => n / 10 })
</script>

<template>
  <input v-model="model">
  <button @click="count += 10">{{ count }}</button>
</template>
