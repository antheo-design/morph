<script setup>
import { computed, inject } from 'vue'
import { listKey } from './keys'

const tabs = inject('tabs')
const count = inject('count')
const settings = inject('settings')
const { active, select } = inject('tabs')
const { rows, add, size } = inject(listKey)
const title = computed(() => `${tabs.label}: ${tabs.active.value} of ${count.value}`)
</script>

<template>
  <section :title="title" :class="{ dense: settings.dense }">
    <button @click="tabs.select('b')">{{ tabs.active.value }} {{ tabs.double.value }}</button>
    <button @click="select('c')">{{ active }}</button>
    <button @click="add">{{ size }}</button>
    <i v-for="row in rows" :key="row">{{ row }}</i>
  </section>
</template>
