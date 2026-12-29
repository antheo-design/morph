<script setup lang="ts">
import { ref } from 'vue'
import Button from './ui/Button.vue'
import Label from './ui/Label.vue'
import Separator from './ui/Separator.vue'
import Switch from './ui/Switch.vue'

const on = ref(false)
const locked = ref(false)
const heard = ref<string[]>([])
</script>

<template>
  <form @submit.prevent="heard.push('submit')">
    <Label for="mode" class="font-medium" title="Mode">Mode</Label>
    <Switch id="mode" v-model="on" :disabled="locked" aria-label="Mode" class="ml-2" @click="heard.push('click')">
      <template #thumb="{ checked }">{{ checked ? 'on' : 'off' }}</template>
    </Switch>
    <Switch :default-value="true" aria-label="Second" @update:model-value="(value) => heard.push(String(value))" />
    <Separator label="more" id="line" />
    <Separator orientation="vertical" :decorative="false" />
    <Button size="sm" type="button" @click="on = !on">flip</Button>
    <Button as="a" href="#top">up</Button>
    <Button as-child class="wide"><button type="button" title="inner" @click="locked = !locked">lock</button></Button>
    <p>{{ on }} {{ locked }} {{ heard.join(',') }}</p>
  </form>
</template>
