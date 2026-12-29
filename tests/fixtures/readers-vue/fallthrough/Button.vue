<script setup lang="ts">
import { useAttrs, computed } from 'vue'
withDefaults(defineProps<{ type?: 'button' | 'submit' }>(), { type: 'button' })
const attrs = useAttrs()
const named = computed(() => Boolean(attrs['aria-label']))
const press = () => {}
</script>
<template><button :type="type" class="btn" :class="{ named }" style="margin: 1px" @click="press"><slot>none</slot></button></template>
