<script setup lang="ts">
import { ref } from 'vue'
import Button from './Button.vue'
const n = ref(0)
</script>
<template>
  <Button class="mine" :class="{ hot: n > 1 }" style="color: red" :style="{ top: n + 'px' }" title="t" :disabled="n > 6" data-x="1" @click="n++" @focus="n += 0">go {{ n }}</Button>
  <Button @click="n = 0" aria-label="r" type="submit" />
</template>
