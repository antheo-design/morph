<script setup lang="ts">
import { computed, shallowRef, useId } from 'vue'
import { useProxiedModel } from './proxied-model'

const props = defineProps({
  modelValue: { type: [Number, String], default: 0 },
  length: { type: [Number, String], default: 5 },
  clearable: Boolean,
  hover: Boolean,
  readonly: Boolean,
  itemLabels: Array as () => string[],
})
const emit = defineEmits({ 'update:modelValue': (value: number | string) => true })
const rating = useProxiedModel(props, emit)
const normalizedValue = computed(() => Math.min(Math.max(Number(rating.value ?? 0), 0), Number(props.length)))
const range = computed(() => Array.from({ length: Number(props.length) }, (_, i) => i + 1))
const hoverIndex = shallowRef(-1)
const name = useId()
const items = computed(() =>
  range.value.map((value) => {
    const isHovering = props.hover && hoverIndex.value > -1
    const isFilled = normalizedValue.value >= value
    const isHovered = hoverIndex.value >= value
    return { value, isFilled: isHovering ? isHovered : isFilled, isHovered }
  }),
)
const events = computed(() => [0, ...range.value].map((value) => ({
  onMouseenter: props.hover ? () => { hoverIndex.value = value } : undefined,
  onMouseleave: props.hover ? () => { hoverIndex.value = -1 } : undefined,
  onClick: () => {
    if (props.readonly) return
    rating.value = normalizedValue.value === value && props.clearable ? 0 : value
  },
})))
</script>

<template>
  <div class="v-rating" :class="{ 'v-rating--readonly': readonly }">
    <button v-for="(item, i) in items" :key="i" type="button" :name="name" :disabled="readonly" :aria-label="itemLabels?.[i] ?? `rate ${item.value}`" v-bind="events[i + 1]">
      <slot name="item" v-bind="item" :index="i">{{ item.isFilled ? '*' : '-' }}</slot>
    </button>
  </div>
</template>
