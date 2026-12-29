<script setup lang="ts">
import { ref } from 'vue'
const emit = defineEmits({
  submit: (value: string) => value.length > 0,
  'row-click': null,
  done: null,
})
const text = ref('hello')
function send(event: Event) {
  event.preventDefault()
  if (!text.value) return
  emit('submit', text.value)
  emit('done')
  text.value = ''
}
</script>

<template>
  <form @submit="send">
    <input v-model="text">
    <button>Send</button>
  </form>
  <p @click="emit('row-click', $event)">row</p>
  <p @click="$emit('done')">done</p>
</template>
