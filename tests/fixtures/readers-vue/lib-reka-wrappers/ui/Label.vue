<script setup lang="ts">
import { computed, type HTMLAttributes } from 'vue'
import { Label, type LabelProps } from 'reka-ui'
import { cn } from './utils'

const props = defineProps<LabelProps & { class?: HTMLAttributes['class'] }>()

const delegatedProps = computed(() => {
  const { class: _, ...delegated } = props

  return delegated
})
</script>

<template>
  <Label data-slot="label" v-bind="delegatedProps" :class="cn('text-sm', props.class)">
    <slot />
  </Label>
</template>
