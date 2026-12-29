<script setup lang="ts">
import { ref } from 'vue'
import Table from './Table.vue'
const rows = ref([{ id: 1, name: 'a' }, { id: 2, name: 'b' }])
const n = ref(0)
</script>
<template>
  <button @click="n++">{{ n }}</button>
  <button @click="rows.reverse()">turn</button>
  <Table :rows="rows">
    <template #head>Head {{ n }}</template>
    <template #cell="{ row, index: i = 9, last = false }"><b @click="n += row.id">{{ i }} {{ row.name }}{{ last ? '.' : ',' }}</b></template>
    <template v-if="n > 1" #foot>foot {{ n }}</template>
  </Table>
  <Table :rows="[]" />
  <Table :rows="rows" #cell="scope">{{ scope.row.name }}{{ scope.index }}</Table>
</template>
