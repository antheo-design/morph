<script setup lang="ts">
import { ref } from 'vue'
import TreeNode from './TreeNode.vue'
import type { Item } from './types'
const items = ref<Item[]>([
  { id: 'src', label: 'src', children: [{ id: 'app', label: 'app.vue' }, { id: 'lib', label: 'lib', children: [{ id: 'util', label: 'util.ts' }] }] },
  { id: 'readme', label: 'README.md' },
])
const picked = ref<string>()
</script>

<template>
  <ul role="tree">
    <TreeNode v-for="item in items" :key="item.id" :item="item" :picked="picked" @pick="(id) => (picked = id)" />
  </ul>
  <p>{{ picked || 'none' }}</p>
</template>
