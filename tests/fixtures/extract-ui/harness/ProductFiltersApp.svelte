<script lang="ts">
  // Test-only (M6): the sliced ProductFilters with the app's values as props; the callbacks do what the React app does.
  import ProductFilters from './ProductFilters.svelte';

  const searchParams = new URLSearchParams('category=bags');
  let user = $state<{ id: string; name: string } | null>({ id: 'u1', name: 'Ada' });
  let lastPush = $state('');
</script>

<ProductFilters title="Products" pathname="/products" {searchParams} {user} onRouterPush={(href: string) => (lastPush = href)} onLogout={() => (user = null)} /><p class="px-4 font-sans text-xs text-neutral-500">{lastPush || 'No navigation yet'}</p><input readonly aria-label="Last navigation" class="mx-4 font-sans text-xs" value={lastPush} />
