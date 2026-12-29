<script setup lang="ts" generic="T extends { id: number }">
defineProps<{ items: T[]; title?: string }>()
defineSlots<{ default(props: { item: T; index: number }): any; header?(props: { count: number }): any; empty?(): any; title?(): any }>()
</script>

<template>
  <section>
    <header v-if="$slots.header"><slot name="header" :count="items.length" /></header>
    <h4><slot name="title">{{ title }}</slot></h4>
    <ul v-if="items.length"><li v-for="(item, index) in items" :key="item.id"><slot :item="item" :index="index" /></li></ul>
    <slot v-else name="empty"><em>nothing</em></slot>
  </section>
</template>
