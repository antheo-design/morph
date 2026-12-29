<script setup>
import { toRef, toRefs, computed } from 'vue'
const props = defineProps(['name', 'long-name', 'size'])
const { size } = toRefs(props)
const name = toRef(props, 'name')
const longer = toRef(() => props.longName)
const all = computed(() => [name.value, longer.value, size.value].filter(Boolean).join(' / '))
</script>

<template>
  <p :data-size="size">{{ all }}</p><p>{{ name }}</p>
</template>
