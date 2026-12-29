<script setup lang="ts">
import { inject } from 'vue'
import { anchorKey } from './anchor'

const shared = inject(anchorKey)!
</script>

<template>
  <input :ref="shared.input" aria-label="field" />
</template>
