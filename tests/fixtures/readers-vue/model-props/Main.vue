<script setup lang="ts">
import { ref } from 'vue'
import Field from './Field.vue'
const name = ref('ab'); const age = ref<number | string>(3); const on = ref(false)
</script>
<template>
  <Field v-model.trim="name" v-model:age.number="age" v-model:on="on" />
  <p>{{ name }}|{{ age }}|{{ typeof age }}|{{ on }}</p>
</template>
