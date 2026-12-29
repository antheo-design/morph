<script setup lang="ts">
import { ref } from 'vue'
import List from './List.vue'
const items = ref([{ id: 1, name: 'a' }, { id: 2, name: 'b' }])
const picked = ref(0)
</script>

<template>
  <div>
    <List :items="items" title="First">
      <template #header="{ count }"><b>{{ count }} rows</b></template>
      <template #default="{ item, index }"><button @click="picked = item.id">{{ index }} {{ item.name }} {{ picked === item.id }}</button></template>
    </List>
    <List :items="[]"><template #title>Second</template><template #empty>none at all</template></List>
    <List v-slot="{ item: { name } }" :items="items">{{ name }}</List>
    <List :items="[] as { id: number }[]" title="Last" />
    <button @click="items.pop()">pop</button>
  </div>
</template>
