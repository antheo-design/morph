<script setup lang="ts">
import { effectScope, onScopeDispose, ref, watch, watchEffect } from 'vue'

const n = ref(0)
const twice = ref(0)
const log = ref<string[]>([])
const say = (text: string) => { log.value = [...log.value, text] }

const scope = effectScope()
scope.run(() => {
  watchEffect(() => { twice.value = n.value * 2 })
  watch(n, (now, before, onCleanup) => {
    say(`${before} to ${now}`)
    onCleanup(() => say(`leaves ${now}`))
  })
  onScopeDispose(() => say('over'))
})

const second = effectScope()
second.run(() => {
  watch(n, (now) => say(`second ${now}`))
})
</script>

<template>
  <button @click="n++">{{ n }}</button>
  <button @click="scope.stop()">stop</button>
  <button @click="second.stop()">stop the second</button>
  <output>{{ twice }}</output>
  <p v-for="(line, i) in log" :key="i">{{ line }}</p>
</template>
