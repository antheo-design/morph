<script lang="ts">
  let { onSeen }: { onSeen?: (what: string) => void } = $props();
  let x = $state(0);
  let text = $state('');
  const move = (e: PointerEvent) => { x = e.clientX; };
  const handlers = { save: () => onSeen?.('save'), drop: () => onSeen?.('drop') };
</script>

<div onpointermove={move} onclickcapture={() => onSeen?.('capture')} onclick={() => onSeen?.('outer')} role="presentation">
  <button onclick={(e) => { e.stopPropagation(); onSeen?.('inner'); }}>Inner</button>
  <button onclick={handlers.save}>Save</button>
  <button ondblclick={handlers.drop} onfocus={() => (text = 'focus')} onblur={() => (text = 'blur')}>Drop</button>
  <input value={text} oninput={(e) => (text = e.currentTarget.value)} onkeydown={(e) => e.key === 'Enter' && onSeen?.(text)} />
</div>
<p>{x} {text}</p>
