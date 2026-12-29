<script setup lang="ts">
import { computed, useAttrs, useSlots } from 'vue'
defineOptions({ inheritAttrs: false })
defineProps<{ label?: string }>()
const attrs = useAttrs()
const slots = useSlots()
const rest = computed(() => {
  const { class: _, ...others } = attrs
  return others
})
</script>

<template>
  <div class="field" :class="$attrs.class">
    <label v-if="label || slots.label"><slot name="label">{{ label }}</slot></label>
    <input class="control" v-bind="rest">
    <small v-if="$slots.default"><slot /></small>
  </div>
</template>
