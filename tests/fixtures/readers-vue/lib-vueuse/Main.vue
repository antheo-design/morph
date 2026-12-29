<script setup lang="ts">
import { computed, ref } from 'vue'
import { useCounter, useDebounced, useEventListener, useInterval, useLocalStorage, useToggle } from './core'

const { count, inc, dec, reset } = useCounter(2, { min: 0, max: 5 })
const [on, toggle] = useToggle()
const text = ref('')
const slow = useDebounced(text, 200)
const saved = useLocalStorage('saved-name', 'nobody')
const { counter, pause, resume, isActive } = useInterval(150)
const keys = ref<string[]>([])
useEventListener(() => window, 'keydown', (e) => { keys.value = [...keys.value.slice(-2), (e as KeyboardEvent).key] })
const summary = computed(() => `${count.value}/${on.value}/${slow.value}`)
</script>

<template>
  <div>
    <button @click="inc()">plus</button><button @click="dec(2)">minus</button><button @click="reset()">reset {{ count }}</button>
    <button :aria-pressed="on" @click="toggle()">toggle</button>
    <button @click="toggle(true)">on</button>
    <input v-model="text">
    <input v-model="saved">
    <button @click="isActive ? pause() : resume()">{{ isActive ? 'pause' : 'resume' }} {{ counter }}</button>
    <p>{{ summary }} {{ saved }} {{ keys.join(' ') }}</p>
  </div>
</template>
