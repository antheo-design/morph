<script lang="ts">
import { computed, defineComponent, onMounted, ref, watch, type PropType } from 'vue'
type Item = { value: string; label: string }
export default defineComponent({
  name: 'PickOne',
  props: { modelValue: { type: String, default: '' }, items: { type: Array as PropType<Item[]>, required: true } },
  emits: ['update:modelValue', 'log'],
  setup(props, { emit, expose, slots }) {
    const open = ref(false)
    const root = ref<HTMLElement | null>(null)
    const current = computed(() => props.items.find((i) => i.value === props.modelValue))
    const pick = (item: Item) => {
      emit('update:modelValue', item.value)
      open.value = false
    }
    watch(open, (is) => { if (is) root.value?.focus() }, { flush: 'post' })
    onMounted(() => emit('log', !!slots.default))
    expose({ close: () => { open.value = false } })
    return { open, root, current, pick, toggle: () => { open.value = !open.value } }
  },
})
</script>

<template>
  <div ref="root" tabindex="-1">
    <button @click="toggle">{{ current?.label ?? 'Pick one' }}</button>
    <ul v-show="open"><li v-for="item in items" :key="item.value" :aria-selected="item.value === modelValue" @click="pick(item)">{{ item.label }}</li></ul>
  </div>
</template>
