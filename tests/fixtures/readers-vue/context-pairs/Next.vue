<script setup lang="ts">
import { useSidebar } from './sidebar'
import { useCarousel } from './useCarousel'

const { at, canNext, next } = useCarousel()
const sidebar = useSidebar()
</script>

<template>
  <button :disabled="!canNext" @click="next">{{ at }} {{ sidebar.open.value ? 'beside' : 'alone' }}</button>
</template>
