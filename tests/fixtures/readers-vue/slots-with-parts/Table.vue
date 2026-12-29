<script setup lang="ts">
defineProps<{ rows: { id: number; name: string }[] }>()
defineSlots<{ head(): any; cell(p: { row: { id: number; name: string }; index: number; last?: boolean }): any; foot(): any; empty(): any }>()
</script>
<template>
  <section>
    <header v-if="$slots.head"><slot name="head" /></header>
    <p v-for="(row, index) in rows" :key="row.id"><slot name="cell" :row="row" :index="index" v-bind="index === rows.length - 1 ? { last: true } : {}">plain {{ row.name }}</slot></p>
    <slot v-if="!rows.length" name="empty">nothing</slot>
    <footer v-if="$slots.foot"><slot name="foot" /></footer>
  </section>
</template>
