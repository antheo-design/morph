<script lang="ts">
  import type { Snippet } from 'svelte';
  interface Row { name: string; price: number }
  interface Props { rows: Row[]; row?: Snippet<[item: Row, index: number]>; empty?: Snippet; children?: Snippet; badge?: Snippet<[text: string]>; onpick?: (name: string) => void }
  let { rows, row, empty, children, badge, onpick }: Props = $props();
</script>

<table>
  <caption>{@render children?.()}</caption>
  <tbody>
    {#each rows as r, i}
      <tr onclick={() => onpick?.(r.name)}>{#if row}{@render row(r, i)}{:else}<td>{r.name}</td>{/if}</tr>
    {:else}
      <tr>
        {#if empty}{@render empty()}{:else}<td>empty {@render badge?.('0')}</td>{/if}
      </tr>
    {/each}
  </tbody>
</table>
