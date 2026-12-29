<script setup lang="ts">
import { computed, ref } from 'vue'
import A from './A.vue'
import B from './B.vue'
const tab = ref<'a' | 'b'>('a')
const views = { a: A, b: B }
const Current = computed(() => views[tab.value])
const level = ref(2)
</script>

<template>
  <div>
    <button @click="tab = tab === 'a' ? 'b' : 'a'">{{ tab }}</button>
    <component :is="Current" text="one">in</component>
    <component :is="tab === 'a' ? A : B" text="two" />
    <component :is="'h' + level" class="head" @click="level++">title</component>
    <component :is="tab === 'b' ? 'a' : 'span'" :href="tab === 'b' ? '#' : undefined">tag</component>
  </div>
</template>
