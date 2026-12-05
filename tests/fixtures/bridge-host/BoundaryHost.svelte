<script lang="ts">
  import WebGLErrorBoundary from '../../../../../src/components/ui/liquid-glass-carousel-utils/WebGLErrorBoundary.svelte';
  let label = $state('Scene one');
</script>

<div style="padding: 16px; font-family: sans-serif"><button type="button" onclick={() => (label = 'Scene two is ready')}>Change</button><p><WebGLErrorBoundary children={label} /></p></div>
