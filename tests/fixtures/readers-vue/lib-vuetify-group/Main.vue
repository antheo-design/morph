<script setup lang="ts">
import { ref } from 'vue'
import RatingBar from './RatingBar.vue'
const score = ref(2)
const history = ref<number[]>([])
</script>

<template>
  <div>
    <RatingBar v-model="score" :length="4" clearable hover @update:model-value="history.push($event)">
      <template #item="{ value, isFilled, index }"><b v-if="isFilled">{{ value }}</b><i v-else>{{ index }}</i></template>
    </RatingBar>
    <RatingBar :length="2" readonly :model-value="1" />
    <p>{{ score }} [{{ history }}]</p>
  </div>
</template>
