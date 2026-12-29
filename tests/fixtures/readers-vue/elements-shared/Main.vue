<script setup lang="ts">
import { ref } from 'vue'
import { provideAnchor, useFocusOnce, useSeen, useTagOf } from './anchor'
import Field from './Field.vue'
import Inner from './Inner.vue'

const { anchor } = provideAnchor()
const wide = ref(false)
const own = ref<HTMLInputElement | null>(null)
const tag = useTagOf(anchor)
const seen = useSeen(anchor)
useFocusOnce(own)
</script>

<template>
  <div>
    <h2 v-if="!wide" id="small" ref="anchor">narrow</h2>
    <button aria-label="width" @click="wide = !wide">{{ tag }}</button>
    <ol>
      <li v-for="(entry, i) in seen" :key="i">{{ entry }}</li>
    </ol>
    <input ref="own" aria-label="own" />
    <Field />
    <Inner />
  </div>
</template>
