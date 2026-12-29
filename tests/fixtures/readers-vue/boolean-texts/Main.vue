<script setup lang="ts">
import { ref } from 'vue'
import Switch from './Switch.vue'
const text = ref('')
</script>

<template>
  <Switch checked="" disabled="disabled" either="" read-only="read-only" />
  <Switch :checked="''" :read-only="text === 'a' ? '' : 'no'" />
  <Switch checked read-only />
  <Switch :checked="text" />
  <button @click="text = text === '' ? 'checked' : text === 'checked' ? 'other' : ''">{{ text }}</button>
</template>
