<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import Inner from './Inner.vue'
const emit = defineEmits<{ log: [text: string] }>()
const n = ref(1)
const shown = ref(true)
let timer: ReturnType<typeof setInterval> | undefined
const ticks = ref(0)
onMounted(() => {
  emit('log', 'parent mounted')
  timer = setInterval(() => ticks.value++, 700)
})
onUnmounted(() => clearInterval(timer))
</script>

<template>
  <div><button @click="n++">n</button><button @click="shown = !shown">toggle</button><Inner v-if="shown" :n="n" @log="emit('log', $event)" /><i>{{ ticks }}</i></div>
</template>
