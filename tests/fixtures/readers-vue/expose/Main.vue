<script setup lang="ts">
import { ref, useTemplateRef } from 'vue'
import Child from './Child.vue'
const child = useTemplateRef<InstanceType<typeof Child>>('child')
const said = ref(0)
function go() {
  child.value?.focus()
  said.value++
}
</script>

<template>
  <div><button @click="go">focus {{ said }}</button><button @click="child?.reset()">reset</button><Child ref="child" /></div>
</template>
