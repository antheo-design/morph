<script>
export default {
  name: 'StepButton',
  props: { step: { type: Number, default: 1 }, label: String },
  emits: ['step'],
  computed: { text() { return this.label || `+${this.step}` } },
}
</script>

<template><button @click="$emit('step', step)">{{ text }}</button></template>
