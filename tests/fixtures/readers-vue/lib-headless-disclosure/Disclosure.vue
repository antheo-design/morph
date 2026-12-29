<script setup lang="ts">
import { computed, provide, ref, useId } from 'vue'
import { DisclosureContext } from './context'

const props = withDefaults(defineProps<{ as?: string; defaultOpen?: boolean }>(), { as: 'div' })
defineSlots<{ default(props: { open: boolean; close: () => void }): unknown }>()
const open = ref(props.defaultOpen)
const id = useId()
const label = computed(() => (open.value ? 'open' : 'closed'))
const close = () => { open.value = false }
provide(DisclosureContext, { open, buttonId: `${id}-button`, panelId: `${id}-panel`, label, toggle: () => { open.value = !open.value }, close })
</script>

<template>
  <component :is="as"><slot :open="open" :close="close" /></component>
</template>
