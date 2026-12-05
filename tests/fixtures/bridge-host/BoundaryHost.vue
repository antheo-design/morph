<script setup lang="ts">
import { ref } from 'vue';
import WebGLErrorBoundary from '../../../../../src/components/ui/liquid-glass-carousel-utils/WebGLErrorBoundary.vue';
const label = ref('Scene one');
</script>

<template>
  <div :style="{ padding: '16px', fontFamily: 'sans-serif' }">
    <button type="button" @click="label = 'Scene two is ready'">Change</button>
    <p>
      <WebGLErrorBoundary>{{ label }}</WebGLErrorBoundary>
    </p>
  </div>
</template>
