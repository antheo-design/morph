<script setup lang="ts">
import { computed, Fragment, h, ref, type VNode } from 'vue'
import Tag from './Tag.vue'
const props = defineProps<{ rows: { id: string; label: string; n: number }[]; as?: string }>()
const emit = defineEmits<{ pick: [id: string] }>()
const open = ref(false)
const list = computed(() => props.rows.map((row, i) => h('li', { key: row.id, class: ['row', { odd: i % 2 }], onClick: () => emit('pick', row.id) }, [row.label, row.n > 2 && h('b', String(row.n))])))
function head(): VNode {
  return h('header', { style: { width: '20px', color: 'red' }, tabindex: 0, onClick: () => { open.value = !open.value } }, open.value ? [h('span', 'open'), ' ', 3] : 'shut')
}
const wrap = () => h(props.as ?? 'section', { id: 'w' }, [h(Tag, { value: 'a' }, () => 'A'), h(Tag, { value: 'b' }, { default: () => [h('i', 'B')] }), h(Fragment, [h('u', 'x')])])
</script>

<template>
  <component :is="head()" />
  <ul><component :is="item" v-for="item in list" :key="item.key ?? undefined" /></ul>
  <component :is="wrap()" />
</template>
