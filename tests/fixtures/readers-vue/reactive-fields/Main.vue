<script setup lang="ts">
import { computed, reactive, toRefs, watch } from 'vue'
const emit = defineEmits<{ log: [text: string] }>()
const form = reactive({ name: '', age: 20, address: { city: 'Rome', zip: '' } })
const { age } = toRefs(form)
const valid = computed(() => form.name.length > 2 && age.value > 21)
watch(() => form.address.city, (city, old) => emit('log', `${old} to ${city}`))
watch(form, (now) => emit('log', JSON.stringify(now)))
function reset() {
  Object.assign(form, { name: '', age: form.age + 1 })
}
function move() {
  form.address = { city: 'Oslo', zip: '1' }
}
</script>

<template>
  <form @submit.prevent="emit('log', 'sent')">
    <input v-model="form.name"><input v-model.number="age" type="number"><input v-model="form.address.city">
    <button :disabled="!valid">Save</button><button type="button" @click="reset">Reset</button><button type="button" @click="move">Move</button>
  </form>
</template>
