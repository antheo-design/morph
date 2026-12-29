<script setup>
import { computed, provide, reactive, ref } from 'vue'
import Child from './Child.vue'
import { listKey } from './keys'

const active = ref('a')
const count = ref(0)
const settings = reactive({ dense: false })
const rows = ref([1, 2])
provide('tabs', { active, select: (id) => { active.value = id }, label: 'tabs', double: computed(() => count.value * 2) })
provide('count', count)
provide('settings', settings)
provide(listKey, { rows, add: () => rows.value.push(rows.value.length + 1), size: computed(() => rows.value.length) })
</script>

<template>
  <div>
    <button @click="count++">{{ count }}</button>
    <button @click="settings.dense = !settings.dense">dense</button>
    <Child />
  </div>
</template>
