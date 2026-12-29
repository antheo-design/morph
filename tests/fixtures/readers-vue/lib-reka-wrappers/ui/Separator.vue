<script setup lang="ts">
import type { SeparatorProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { reactiveOmit } from '@vueuse/core'
import { Separator } from 'reka-ui'
import { cn } from './utils'

defineOptions({ inheritAttrs: false })

const props = withDefaults(defineProps<SeparatorProps & { class?: HTMLAttributes['class']; label?: string }>(), {
  orientation: 'horizontal',
  decorative: true,
})

const delegatedProps = reactiveOmit(props, ['class', 'label'])
</script>

<template>
  <Separator v-bind="{ ...delegatedProps, ...$attrs }" :class="cn(props.orientation === 'vertical' ? 'h-full' : 'w-full', props.class)">
    <span v-if="props.label">{{ props.label }}</span>
  </Separator>
</template>
