<script lang="ts" module>
import { cn, type WithElementRef } from './utils.js';
import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';
export const variants = { default: 'bg-black', ghost: 'bg-none' };
export type ButtonVariant = keyof typeof variants;
export type ButtonProps = WithElementRef<HTMLButtonAttributes> & WithElementRef<HTMLAnchorAttributes> & { variant?: ButtonVariant };
</script>
<script lang="ts">
let { class: className, variant = 'default', ref = $bindable(null), href = undefined, type = 'button', disabled, children, ...restProps }: ButtonProps = $props();
</script>
{#if href}
<a bind:this={ref} data-slot="button" class={cn(variants[variant], className)} href={disabled ? undefined : href} aria-disabled={disabled} tabindex={disabled ? -1 : undefined} {...restProps}>{@render children?.()}</a>
{:else}
<button bind:this={ref} data-slot="button" class={cn(variants[variant], className)} {type} {disabled} {...restProps}>{@render children?.()}</button>
{/if}
