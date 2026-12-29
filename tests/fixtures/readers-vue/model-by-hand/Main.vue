<script setup lang="ts">
import { reactive } from 'vue'
import Toggle from './Toggle.vue'
const settings = reactive({ mail: true, push: false, deep: { sound: true } })
</script>

<template>
  <div>
    <Toggle v-model="settings.mail" label="Mail" />
    <Toggle v-model="settings.push">Push</Toggle>
    <Toggle v-model="settings.deep.sound" label="Sound" />
    <pre>{{ settings }}</pre>
  </div>
</template>
