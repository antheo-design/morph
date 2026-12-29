<script setup lang="ts">
import { computed, inject } from 'vue'
import { anchorKey } from './anchor'

const { anchor, input } = inject(anchorKey)!
const name = computed(() => anchor.value?.id ?? 'no anchor')
</script>

<template>
  <p>{{ name }} <button aria-label="focus" @click="input?.focus()">focus</button></p>
</template>
