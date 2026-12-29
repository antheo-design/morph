<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useForm } from './use-form'

const { values, errors, touched, isValid, submit, reset } = useForm(
  { email: '', age: 18, plan: 'free', terms: false },
  {
    email: (v) => (/^\S+@\S+$/.test(v) ? '' : 'Write an email address'),
    age: (v) => (Number(v) >= 18 ? '' : 'Too young'),
    terms: (v) => (v ? '' : 'Agree first'),
  },
)
const sent = ref<string[]>([])
const layout = reactive({ dense: false })
const failed = computed(() => Object.values(errors.value).filter(Boolean).length)
const onSubmit = submit((all) => { sent.value.push(JSON.stringify(all)) })
</script>

<template>
  <form :class="{ dense: layout.dense }" @submit.prevent="onSubmit">
    <label>Email <input :value="values.email" type="email" @input="values = { ...values, email: ($event.target as HTMLInputElement).value }" @blur="touched = { ...touched, email: true }"></label>
    <p v-if="touched.email && errors.email" role="alert">{{ errors.email }}</p>
    <label><input type="checkbox" :checked="values.terms" @change="values = { ...values, terms: !values.terms }"> Terms</label>
    <button :disabled="!isValid">Send</button>
    <button type="button" @click="reset">Reset</button>
    <button type="button" @click="layout.dense = !layout.dense">Dense</button>
    <p>{{ failed }} to fix</p>
    <pre v-for="(line, i) in sent" :key="i">{{ line }}</pre>
  </form>
</template>
