<script setup lang="ts">
defineOptions({ inheritAttrs: false })
defineProps<{ label: string }>()
</script>

<template>
  <label :class="$attrs.class">{{ label }}<input v-bind="{ ...$attrs, class: undefined }" type="text"></label>
  <i v-bind="{ ...$attrs, class: 'mine' }">i</i>
  <b class="own" v-bind="{ ...$attrs, class: 'mine' }">b</b>
</template>
