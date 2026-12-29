<script setup lang="ts">
import { computed, inject } from 'vue'
import { groupKey, useMembership } from './field'

const props = defineProps<{ value: string }>()
const group = inject(groupKey, null)
const membership = useMembership()
const isPicked = computed(() => group?.picked.value === props.value)
const press = () => {
  membership?.press()
  group?.pick?.(props.value)
}
</script>

<template>
  <button :disabled="group?.disabled.value" :aria-pressed="group ? isPicked : undefined" @click="press">
    {{ value }} {{ membership?.presses.value ?? 'alone' }} {{ membership?.group.picked.value?.length }} {{ group === null ? 'no group' : 'in a group' }}
  </button>
</template>
