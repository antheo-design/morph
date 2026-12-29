<script setup lang="ts">
import { computed } from 'vue'

interface Base { tone?: 'info' | 'warn' }
interface Props extends Base {
  title: string
  tags?: string[]
  meta?: { by: string; at?: number }
  open?: boolean
  format?: (n: number) => string
  count?: number
}
const props = withDefaults(defineProps<Props>(), {
  tone: 'info',
  tags: () => ['none'],
  meta: () => ({ by: 'nobody' }),
  count: 3,
})
const emit = defineEmits<{ (e: 'pick', tag: string, index: number): void; (e: 'item-seen', id: number): void }>()
const label = computed(() => `${props.title} (${props.tone})`)
</script>

<template>
  <section :data-tone="tone">
    <h3>{{ label }}</h3>
    <p v-if="open">open</p>
    <p v-else>closed</p>
    <button v-for="(tag, i) in props.tags" :key="tag" @click="emit('pick', tag, i)">{{ tag }}</button>
    <button @click="$emit('item-seen', count)">{{ meta.by }} {{ meta.at }} {{ format ? format(count) : count }}</button>
  </section>
</template>
