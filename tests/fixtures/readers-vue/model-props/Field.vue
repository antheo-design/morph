<script setup lang="ts">
const [name, mods] = defineModel<string>({ set: (v) => (mods.trim ? v.trim() + '!' : v) })
const age = defineModel<number | string>('age', { default: 1 })
const on = defineModel<boolean>('on')
</script>
<template>
  <input :value="name" @input="name = ($event.target as HTMLInputElement).value + ' '">
  <input :value="age" @input="age = ($event.target as HTMLInputElement).value">
  <input type="checkbox" v-model="on"><b>{{ on }}</b>
</template>
