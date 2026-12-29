<script setup lang="ts">
import { ref } from 'vue'
import Field from './Field.vue'
const text = ref('')
const seen = ref('')
</script>

<template>
  <div>
    <Field class="big" label="Name" placeholder="Your name" :value="text" @input="text = ($event.target as HTMLInputElement).value" @focus="seen = 'focus'" />
    <Field type="email"><template #label><b>Mail</b></template>We never share it.</Field>
    <p>{{ text }} {{ seen }}</p>
  </div>
</template>
