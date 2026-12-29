<template>
  <component
    :is="tag"
    ref="_ref"
    v-bind="tag === 'button' ? { type: nativeType, disabled: isDisabled || loading } : {}"
    :class="[
      ns('button'),
      ns('button', type),
      { 'is-loading': loading, 'is-disabled': isDisabled, 'is-round': round, 'is-circle': circle },
    ]"
    :style="buttonStyle"
    @click="handleClick"
  >
    <template v-if="loading">
      <slot v-if="$slots.loading" name="loading" />
      <i v-else class="spin">*</i>
    </template>
    <i v-else-if="icon || $slots.icon"><slot name="icon">{{ icon }}</slot></i>
    <span v-if="$slots.default" :class="{ [ns('text')]: true, 'is-expand': shouldAddSpace }"><slot /></span>
    <span v-else>empty</span>
  </component>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue'
import { buttonEmits, buttonProps } from './button'
import { useNamespace } from './use-namespace'

defineOptions({ name: 'ElButton' })
const props = defineProps(buttonProps)
const emit = defineEmits(buttonEmits)
const ns = useNamespace()
const _ref = ref<HTMLButtonElement>()
const isDisabled = computed(() => props.disabled)
const shouldAddSpace = computed(() => props.type === 'primary')
const buttonStyle = computed(() => {
  const styles: Record<string, string> = {}
  if (props.color) {
    styles['--button-color'] = props.color
    styles.backgroundColor = props.color
  }
  return styles
})
const handleClick = (evt: MouseEvent) => {
  if (isDisabled.value || props.loading) {
    evt.stopPropagation()
    return
  }
  emit('click', evt)
}
defineExpose({ ref: _ref, disabled: isDisabled, focus: () => _ref.value?.focus() })
</script>
