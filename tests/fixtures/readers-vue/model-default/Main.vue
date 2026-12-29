<script setup lang="ts">
import { ref } from 'vue'
import Field from './Field.vue'
const name = ref('Ada')
const shown = ref(true)
</script>

<template>
  <div>
    <Field v-model="name" v-model:open="shown" />
    <p v-show="shown">{{ name }}</p>
    <button @click="name = ''">clear</button>
    <Field />
  </div>
</template>
