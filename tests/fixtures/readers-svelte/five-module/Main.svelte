<script module lang="ts">
  export const SIZES = { small: 1, large: 2 } as const;
  let made = 0;
  export function label(size: keyof typeof SIZES) {
    return `${size} (${SIZES[size]})`;
  }
</script>

<script lang="ts">
  let size = $state<keyof typeof SIZES>('small');
  const list = Object.keys(SIZES) as (keyof typeof SIZES)[];
</script>

{#each list as s (s)}
  <button aria-pressed={size === s} onclick={() => (size = s)}>{label(s)}</button>
{/each}
<p>{size}</p>
