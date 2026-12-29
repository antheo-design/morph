<script setup lang="ts">
import { computed, ref } from 'vue'
const n = ref(0)
const id = computed(() => 'i' + n.value)
const more = computed(() => ({ title: 't' + n.value, class: ['m', { odd: n.value % 2 === 1 }], 'data-n': n.value, disabled: n.value > 3 }))
const name = ref<'title' | 'lang'>('title')
</script>

<template>
  <div>
    <button :id @click="n++">{{ n }}</button>
    <button v-bind="more" class="own" @click="n = 0">reset</button>
    <button v-bind="{ type: 'button', ...more }" :title="undefined">x</button>
    <a :href="n > 1 ? '#a' : null" :data-off="false" :data-on="true" :aria-hidden="false" :aria-busy="n > 0" :tabindex="n">link</a>
    <input :disabled="n === 1" :readonly="n > 2" :required="false" :value="n" :placeholder="n > 1 ? '' : undefined">
    <p :hidden="n % 2 === 0" :title="''" :class="null" :style="undefined">p</p>
    <svg viewBox="0 0 10 10" :stroke-width="n"><path :d="`M0 0 L${n} 1`" /></svg>
  </div>
</template>
