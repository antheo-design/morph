<script setup lang="ts">
import { useId } from 'vue'
import { injectField } from './parts'

const props = defineProps<{ id?: string; bare?: boolean }>()
const id = props.id ?? useId()
const field = injectField(null)
</script>

<template>
  <label :for="id">{{ field ? field.name : 'no field' }}</label>
  <input :id="id" :aria-invalid="field?.invalid.value || undefined">
</template>
