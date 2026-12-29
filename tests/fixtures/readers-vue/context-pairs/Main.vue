<script setup lang="ts">
import { computed, ref } from 'vue'
import Next from './Next.vue'
import { provideSidebar } from './sidebar'
import Trigger from './Trigger.vue'
import { useProvideCarousel } from './useCarousel'

const props = withDefaults(defineProps<{ side?: string; size?: number }>(), { side: 'left', size: 3 })
const emit = defineEmits<{ moved: [at: number] }>()
const open = ref(true)
provideSidebar({ open, state: computed(() => (open.value ? 'expanded' : 'collapsed')), side: props.side, toggle: () => { open.value = !open.value } })
const { at } = useProvideCarousel({ size: props.size }, (n) => emit('moved', n))
</script>

<template>
  <section :data-open="open" :data-at="at">
    <Trigger />
    <Next />
  </section>
</template>
