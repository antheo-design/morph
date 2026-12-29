<script setup lang="ts">
import { useDisclosureContext } from './context'
const { as = 'button' } = defineProps<{ as?: string }>()
const { open, toggle, buttonId, panelId, label } = useDisclosureContext('DisclosureButton')
</script>

<template>
  <component :is="as" :id="buttonId" :type="as === 'button' ? 'button' : undefined" :role="as === 'button' ? undefined : 'button'" tabindex="0" :aria-expanded="open" :aria-controls="open ? panelId : undefined" :data-state="label" @click="toggle()" @keydown.enter.space.prevent="toggle()">
    <slot />
  </component>
</template>
