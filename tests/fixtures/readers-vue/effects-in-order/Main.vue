<script setup lang="ts">
import { computed, nextTick, onBeforeMount, onBeforeUnmount, onMounted, onUpdated, ref, watch, watchEffect, watchPostEffect } from 'vue'
const n = ref(0)
const log = ref<string[]>([])
const el = ref<HTMLElement>()
const lines: string[] = []
const say = (s: string) => { lines.push(s) }
onBeforeMount(() => say('before'))
onMounted(() => say('mounted ' + el.value?.textContent))
watch(n, (v, o) => say(`pre ${v} ${o} ${el.value?.textContent}`))
watch(n, (v) => say(`post ${v} ${el.value?.textContent}`), { flush: 'post' })
watch(() => n.value > 1, (v) => say('over ' + v), { once: true })
watchEffect((stop) => { const at = n.value; say('effect ' + at); stop(() => say('left ' + at)) })
watchPostEffect(() => say(`after ${n.value} ${el.value?.textContent}`))
onUpdated(() => say('updated'))
const go = async () => { n.value++; say('now ' + el.value?.textContent); await nextTick(); say('then ' + el.value?.textContent) }
const total = computed(() => n.value * 10)
</script>
<template>
  <b ref="el">{{ n }}</b><button @click="go">go {{ total }}</button><button @click="log = [...lines]">show</button>
  <p v-for="(l, i) in log" :key="i">{{ l }}</p>
</template>
