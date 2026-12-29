<script lang="ts">
  let { value = $bindable([]), options = ['a', 'b'] }: { value?: string[]; options?: string[] } = $props();
  let runs = $state(0);
  let seen = 0;
  const toggle = (option: string) => {
    value = value.includes(option) ? value.filter((v) => v !== option) : [...value, option];
  };
  $effect(() => {
    options;
    seen += 1;
    runs = seen;
  });
</script>

{#each options as option}
  <button aria-pressed={value.includes(option)} onclick={() => toggle(option)}>{option}</button>
{/each}
<i>{runs}</i>
