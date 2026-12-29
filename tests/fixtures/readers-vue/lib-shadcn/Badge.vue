<script setup lang="ts">
import type { HTMLAttributes } from 'vue'
import { badgeVariants, type BadgeVariants } from './variants'
import { cn } from './utils'

const props = defineProps<{ variant?: BadgeVariants; class?: HTMLAttributes['class'] }>()
</script>

<template>
  <button type="button" data-slot="badge" :class="cn(badgeVariants(variant), props.class)">
    <slot />
  </button>
</template>
