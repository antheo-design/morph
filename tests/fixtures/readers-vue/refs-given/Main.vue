<script setup lang="ts">
import { ref } from 'vue'
import { useCounted } from './counted'
import { useDisclosure, useReset, useStepper } from './useDisclosure'

const open = ref(true)
const count = ref(0)
const text = ref('first')
const total = ref(10)
const { close, toggle } = useDisclosure({ open, height: 4 })
const next = useStepper({ count })
const reset = useReset(text, 'again')
const left = useCounted(total, { used: () => count.value, extra: 5 })
</script>

<template>
  <section>
    <button aria-label="toggle" @click="toggle">{{ open ? 'open' : 'closed' }}</button>
    <button aria-label="close" @click="close">close</button>
    <button aria-label="next" @click="next">{{ count }}</button>
    <input v-model="text" aria-label="text" />
    <button aria-label="reset" @click="reset">{{ text }}</button>
    <p>{{ left }} of {{ total }}</p>
  </section>
</template>
