<script setup lang="ts">
import { ref } from 'vue'
import Field from './Field.vue'
import Pager from './Pager.vue'
import Side from './Side.vue'

const name = ref('Ada')
const page = ref(2)
const wide = ref(true)
const heard = ref<string[]>([])
</script>

<template>
  <section>
    <Field v-model="name" class="wide" @update:model-value="(value) => heard.push(`name ${value}`)" />
    <Field default-value="free" @update:model-value="(value) => heard.push(`free ${value}`)" />
    <Pager v-model:page="page" :total="3" />
    <Pager :total="3" @update:page="(value) => heard.push(`page ${value}`)" />
    <Side v-model:open="wide" />
    <Side default-open @update:open="(value) => heard.push(`open ${value}`)" />
    <button type="button" @click="name = ''">clear</button>
    <button type="button" @click="wide = !wide">both</button>
    <p>{{ name }} {{ page }} {{ wide }} {{ heard.join(', ') }}</p>
  </section>
</template>
