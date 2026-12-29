<script setup>
const props = defineProps({
  label: { type: String, required: true },
  size: { type: [String, Number], default: 'md' },
  disabled: Boolean,
  items: { type: Array, default: () => [1, 2] },
  rows: Number,
  check: { type: Boolean, default: true },
})
const emit = defineEmits(['change', 'update:size'])
function grow() {
  emit('update:size', props.size === 'md' ? 'lg' : 'md')
  emit('change', { size: props.size, items: props.items })
}
</script>

<template>
  <div :class="['box', 'box-' + size]">
    <button :disabled="disabled" @click="grow">{{ label }}</button>
    <i v-for="item in items">{{ item }}</i>
    <span>{{ rows }}|{{ disabled }}|{{ check }}</span>
  </div>
</template>
