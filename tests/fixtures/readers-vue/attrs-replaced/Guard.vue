<script setup lang="ts">
import { ref, useAttrs } from 'vue'
defineOptions({ inheritAttrs: false })
const attrs = useAttrs()
const presses = ref(0)
const guard = () => {
  presses.value += 1
  if (presses.value % 2 === 0) (attrs.onClick as (() => void) | undefined)?.()
}
</script>

<template><button v-bind="{ ...$attrs, onClick: guard }"><slot /> {{ presses }}</button></template>
