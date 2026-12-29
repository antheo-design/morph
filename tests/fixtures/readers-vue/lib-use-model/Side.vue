<script setup lang="ts">
import type { Ref } from 'vue'
import { useVModel } from '@vueuse/core'

const props = withDefaults(defineProps<{ defaultOpen?: boolean; open?: boolean }>(), { defaultOpen: false, open: undefined })
const emits = defineEmits<{ 'update:open': [open: boolean] }>()

const open = useVModel(props, 'open', emits, {
  defaultValue: props.defaultOpen ?? false,
  passive: (props.open === undefined) as false,
}) as Ref<boolean>

function toggle() {
  open.value = !open.value
}
</script>

<template>
  <aside :data-state="open ? 'expanded' : 'collapsed'">
    <button type="button" :aria-expanded="open" @click="toggle">side</button>
  </aside>
</template>
