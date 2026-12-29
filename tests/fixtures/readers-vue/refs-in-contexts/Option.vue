<script setup lang="ts">
import { computed } from 'vue'
import { useListbox } from './useListbox'

const props = defineProps<{ value: string }>()
const { active, open, many } = useListbox()
const isActive = computed(() => active.value === props.value)

function choose() {
  active.value = isActive.value ? null : props.value
  if (!many.value) open.value = false
}
</script>

<template>
  <li role="option" :aria-selected="isActive" @click="choose">{{ value }}</li>
</template>
