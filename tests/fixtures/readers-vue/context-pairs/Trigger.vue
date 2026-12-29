<script setup lang="ts">
import { useSidebar } from './sidebar'

const { state, side, toggle } = useSidebar()
</script>

<template>
  <button :data-side="side" :aria-expanded="state === 'expanded'" @click="toggle()">{{ state }}</button>
</template>
