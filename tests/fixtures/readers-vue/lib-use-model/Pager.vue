<script setup lang="ts">
import { useVModel } from '@vueuse/core'

const props = defineProps<{ page?: number; total: number }>()
const emit = defineEmits<{ 'update:page': [page: number] }>()
const page = useVModel(props, 'page', emit, { defaultValue: 1 })

function next() {
  if (page.value < props.total) page.value += 1
}
</script>

<template>
  <nav>
    <button type="button" :disabled="page <= 1" @click="page--">back</button>
    <b>{{ page }} / {{ total }}</b>
    <button type="button" @click="next">next</button>
  </nav>
</template>
