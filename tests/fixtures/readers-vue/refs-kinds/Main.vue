<script setup lang="ts">
import { nextTick, onMounted, ref, useId, useTemplateRef } from 'vue'
const id = useId()
const input = useTemplateRef('field')
const rows = ref<HTMLLIElement[]>([])
const items = ref(['a', 'b'])
const last = ref('')
let made: Element | null = null
const setMade = (el: unknown) => { made = el as Element | null }
async function add() {
  items.value.push('c' + items.value.length)
  await nextTick()
  last.value = `${rows.value.length} ${made?.tagName}`
  input.value?.focus()
}
onMounted(() => { last.value = String(rows.value.length) })
</script>

<template>
  <div>
    <label :for="id">Name</label><input :id="id" ref="field" :aria-describedby="`${id}-hint`">
    <ul><li v-for="item in items" :key="item" ref="rows">{{ item }}</li></ul>
    <em :ref="setMade">{{ last }}</em>
    <button @click="add">add</button>
  </div>
</template>
