<script setup lang="ts">
import Group from './Group.vue'
import Item from './Item.vue'
</script>

<template>
  <Item value="on its own" />
  <Group pickable><Item value="one" /><Item value="three" /></Group>
  <Group><Item value="fixed" /></Group>
</template>
