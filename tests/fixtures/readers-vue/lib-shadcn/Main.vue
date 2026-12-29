<script setup lang="ts">
import { ref } from 'vue'
import { Badge } from './ui'
import Input from './Input.vue'
const name = ref('Ada')
const tone = ref<'default' | 'outline'>('default')
</script>

<template>
  <form @submit.prevent>
    <Input v-model="name" placeholder="Name" class="w-full" />
    <Badge :variant="tone" class="ml-2" @click="tone = tone === 'default' ? 'outline' : 'default'">{{ name }}</Badge>
    <button type="button" @click="name = ''">clear</button>
  </form>
</template>
