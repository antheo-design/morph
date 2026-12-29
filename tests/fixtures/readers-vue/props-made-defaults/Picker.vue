<script setup lang="ts">
const value = defineModel<string[]>({ default: () => [] })
const toggle = (option: string) => {
  value.value = value.value.includes(option) ? value.value.filter((v) => v !== option) : [...value.value, option]
}
</script>

<template>
  <button v-for="option in ['a', 'b']" :key="option" :aria-pressed="value.includes(option)" @click="toggle(option)">{{ option }}</button>
</template>
