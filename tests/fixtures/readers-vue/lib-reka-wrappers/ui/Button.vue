<script setup lang="ts">
import type { PrimitiveProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { Primitive } from 'reka-ui'
import { cn } from './utils'

interface Props extends PrimitiveProps {
  size?: 'sm' | 'lg'
  class?: HTMLAttributes['class']
}

const props = withDefaults(defineProps<Props>(), {
  as: 'button',
})
</script>

<template>
  <Primitive data-slot="button" :as="as" :as-child="asChild" :class="cn('button', size === 'sm' ? 'h-8' : 'h-9', props.class)">
    <slot />
  </Primitive>
</template>
