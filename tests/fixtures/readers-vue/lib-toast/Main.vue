<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'

type Kind = 'success' | 'error' | 'loading'
interface Toast { id: number; kind: Kind; title: string; description?: string; height?: number }

const { limit = 3, duration = 900 } = defineProps<{ limit?: number; duration?: number }>()
const emit = defineEmits<{ dismiss: [id: number]; empty: [] }>()
const toasts = ref<Toast[]>([])
const expanded = ref(false)
const list = ref<HTMLElement | null>(null)
const timers = new Map<number, number>()
let next = 0

function add(kind: Kind, title: string) {
  const id = next++
  toasts.value = [{ id, kind, title }, ...toasts.value].slice(0, limit)
  if (kind !== 'loading') timers.set(id, window.setTimeout(() => dismiss(id), duration))
  return id
}
function dismiss(id: number) {
  const timer = timers.get(id)
  if (timer !== undefined) window.clearTimeout(timer)
  timers.delete(id)
  toasts.value = toasts.value.filter((x) => x.id !== id)
  emit('dismiss', id)
}
async function work() {
  const id = add('loading', 'Saving')
  await nextTick()
  window.setTimeout(() => {
    toasts.value = toasts.value.map((x) => (x.id === id ? { ...x, kind: 'success', title: 'Saved' } : x))
  }, 200)
}
const front = computed(() => toasts.value[0])
const counts = computed(() => toasts.value.reduce<Record<string, number>>((all, x) => ({ ...all, [x.kind]: (all[x.kind] ?? 0) + 1 }), {}))
watch(() => toasts.value.length, (now, before) => { if (!now && before) emit('empty') })
onBeforeUnmount(() => timers.forEach((id) => window.clearTimeout(id)))
</script>

<template>
  <section aria-label="Notifications">
    <button @click="add('success', 'Done')">done</button>
    <button @click="add('error', 'Failed')">fail</button>
    <button @click="work">work</button>
    <ol v-if="toasts.length" ref="list" @mouseenter="expanded = true" @mouseleave="expanded = false">
      <li v-for="(toast, index) in toasts" :key="toast.id" tabindex="0" :data-kind="toast.kind" :data-front="toast === front" :style="{ '--index': index, zIndex: toasts.length - index, opacity: expanded || index < 2 ? 1 : 0 }" @keydown.esc="dismiss(toast.id)">
        <strong>{{ toast.title }}</strong>
        <small v-if="toast.description">{{ toast.description }}</small>
        <button :aria-label="`Close ${toast.title}`" @click.stop="dismiss(toast.id)">x</button>
      </li>
    </ol>
    <p v-for="(n, kind) in counts" :key="kind">{{ kind }}: {{ n }}</p>
  </section>
</template>
