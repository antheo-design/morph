<script setup lang="ts">
import { ref } from 'vue'
const open = ref(false)
const list = ref([1, 2])
</script>

<template>
  <div>
    <button @click="open = !open">open</button><button @click="list.push(list.length + 1)">more</button>
    <Teleport to="body"><div v-if="open" class="layer" @click="open = false">layer</div></Teleport>
    <Transition name="fade" mode="out-in"><p v-if="open" key="1">yes</p><p v-else key="2">no</p></Transition>
    <TransitionGroup tag="ul" name="list"><li v-for="n in list" :key="n">{{ n }}</li></TransitionGroup>
  </div>
</template>
