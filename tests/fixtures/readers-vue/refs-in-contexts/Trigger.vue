<script setup lang="ts">
import { inject } from 'vue'
import { listboxKey } from './keys'

const listbox = inject(listboxKey)!
</script>

<template>
  <button :aria-label="listbox.label" :aria-expanded="listbox.open.value" @click="listbox.open.value = !listbox.open.value">{{ listbox.active.value ?? 'none' }}</button>
</template>
