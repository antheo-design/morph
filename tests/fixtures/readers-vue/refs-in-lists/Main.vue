<script setup lang="ts">
import { ref, useTemplateRef } from 'vue'

const rows = ref<string[]>([])
const items = useTemplateRef<HTMLElement[]>('items')
const cells = ref<HTMLElement[]>([])
const later = ref<HTMLElement[] | null>(null)
const told = ref('')

function tell() {
  const names = (items.value ?? []).map((el) => el.textContent).sort()
  told.value = `${items.value === null ? 'none yet' : names.join(',')} / ${cells.value.length} / ${later.value === null ? 'none yet' : later.value.length}`
}
</script>

<template>
  <button @click="rows.push(`row${rows.length + 1}`)">add</button>
  <button @click="rows.shift()">drop</button>
  <button @click="tell">tell</button>
  <p>{{ told }}</p>
  <ul>
    <li v-for="r in rows" :key="r" ref="items"><b ref="cells">{{ r }}</b><i ref="later">!</i></li>
  </ul>
</template>
