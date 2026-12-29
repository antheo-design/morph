<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Item } from './types'

const props = withDefaults(defineProps<{ item: Item; depth?: number; picked?: string }>(), { depth: 0 })
const emit = defineEmits<{ pick: [id: string] }>()
const open = ref(props.depth < 1)
const isFolder = computed(() => !!props.item.children?.length)
function press() {
  if (isFolder.value) open.value = !open.value
  else emit('pick', props.item.id)
}
</script>

<template>
  <li role="treeitem" :aria-expanded="isFolder ? open : undefined" :aria-selected="picked === item.id">
    <button type="button" :style="{ paddingLeft: `${depth * 12}px` }" @click="press">{{ isFolder ? (open ? 'v' : '>') : '' }} {{ item.label }}</button>
    <ul v-if="isFolder && open" role="group">
      <TreeNode v-for="child in item.children" :key="child.id" :item="child" :depth="depth + 1" :picked="picked" @pick="emit('pick', $event)" />
    </ul>
  </li>
</template>
