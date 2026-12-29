<script setup lang="ts">
import { provideGroup } from './field'

const props = defineProps<{ pickable?: boolean }>()
const { disabled, picked } = provideGroup(props.pickable)
</script>

<template>
  <div>
    <input type="checkbox" v-model="disabled">
    <slot />
    <output>{{ picked }}</output>
  </div>
</template>
