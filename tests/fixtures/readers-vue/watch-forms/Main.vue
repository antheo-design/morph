<script setup lang="ts">
import { ref, watch, watchEffect, watchPostEffect } from 'vue'
const emit = defineEmits<{ log: [...parts: unknown[]] }>()
const a = ref(0)
const b = ref('x')
const list = ref<number[]>([])
const p = ref<HTMLElement | null>(null)
watch(a, (now, old) => emit('log', 'a', now, old))
watch([a, b], ([na, nb], [oa, ob]) => emit('log', 'both', na, nb, oa, ob))
watch(() => a.value > 2, (big) => emit('log', 'big', big))
watch(a, (now) => emit('log', 'at once', now), { immediate: true })
watch(list, (now) => emit('log', 'deep', now.length), { deep: true })
watch(a, () => emit('log', 'only once'), { once: true })
watch(a, (now, _, onCleanup) => {
  onCleanup(() => emit('log', 'clean', now))
})
watch(a, () => emit('log', 'before', p.value?.textContent))
watch(a, () => emit('log', 'after', p.value?.textContent), { flush: 'post' })
watchEffect((onCleanup) => {
  const now = a.value
  onCleanup(() => emit('log', 'effect clean', now))
})
watchPostEffect(() => { emit('log', 'post effect', a.value, p.value?.textContent) })
const stop = watch(a, (now) => {
  emit('log', 'until 4', now)
  if (now > 3) stop()
})
watchEffect(() => { emit('log', 'effect', b.value) })
</script>

<template>
  <div>
    <button @click="a++">a</button>
    <button @click="b += 'y'">b</button>
    <button @click="a++, a++, (b = 'z')">all</button>
    <button @click="list.push(a)">list</button>
    <p ref="p">{{ a }} {{ b }} {{ list.join() }}</p>
  </div>
</template>
