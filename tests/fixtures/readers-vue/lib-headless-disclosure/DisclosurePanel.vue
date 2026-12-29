<script setup lang="ts">
import { useDisclosureContext } from './context'
defineProps<{ static?: boolean }>()
const { open, panelId } = useDisclosureContext('DisclosurePanel')
</script>

<template>
  <div v-if="static || open" :id="panelId"><slot :id="panelId" /></div>
</template>
