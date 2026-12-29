<script setup lang="ts">
import { computed, provide, ref } from 'vue'
import { listboxKey } from './keys'
import Option from './Option.vue'
import Trigger from './Trigger.vue'

const open = ref(false)
const active = ref<string | null>(null)
const picked = ref(0)
provide(listboxKey, { open, active, many: computed(() => picked.value > 1), label: 'fruit' })
</script>

<template>
  <div>
    <Trigger />
    <ul v-if="open" role="listbox">
      <Option v-for="name in ['apple', 'pear']" :key="name" :value="name" />
    </ul>
    <button aria-label="many" @click="picked++">{{ picked }}</button>
  </div>
</template>
