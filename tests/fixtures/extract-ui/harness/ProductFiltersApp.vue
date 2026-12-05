<script setup lang="ts">
// Test-only (M6): the sliced ProductFilters with the app's values as props; the callbacks do what the React app does.
import { ref } from 'vue';
import ProductFilters from './ProductFilters.vue';

const searchParams = new URLSearchParams('category=bags');
const user = ref<{ id: string; name: string } | null>({ id: 'u1', name: 'Ada' });
const lastPush = ref('');
const onRouterPush = (href: string): void => {
  lastPush.value = href;
};
const onLogout = (): void => {
  user.value = null;
};
</script>

<template>
  <ProductFilters title="Products" pathname="/products" :search-params="searchParams" :user="user" :on-router-push="onRouterPush" :on-logout="onLogout" />
  <p class="px-4 font-sans text-xs text-neutral-500">{{ lastPush || 'No navigation yet' }}</p>
  <input readonly aria-label="Last navigation" class="mx-4 font-sans text-xs" :value="lastPush" />
</template>
