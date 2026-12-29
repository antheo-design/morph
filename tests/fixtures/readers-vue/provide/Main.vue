<script setup lang="ts">
import { provide, readonly, ref } from 'vue'
import { groupKey } from './keys'
import Option from './Option.vue'
const emit = defineEmits<{ change: [value: string] }>()
const value = ref('a')
provide(groupKey, {
  value: readonly(value),
  name: '!',
  select(v) {
    value.value = v
    emit('change', value.value)
  },
})
</script>

<template><div><Option value="a">A</Option><Option value="b">B</Option><p>{{ value }}</p></div></template>
