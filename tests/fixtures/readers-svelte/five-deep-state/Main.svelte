<script lang="ts">
  let person = $state({ name: 'Ada', address: { city: 'London', lines: ['1 Row'] } });
  let scores = $state([3, 1, 2]);
  let copy = $state.raw<{ name: string } | null>(null);
  const total = $derived(scores.reduce((a, b) => a + b, 0));
  function rename() {
    person.name = person.name.toUpperCase();
    person.address.city += '!';
    person.address.lines.push(`${person.address.lines.length + 1} Row`);
  }
  function order() {
    scores.sort((a, b) => a - b);
    scores[0]!++;
    scores.length = Math.min(scores.length, 5);
    scores.push(scores.length);
  }
  function keep() {
    copy = $state.snapshot(person);
    person.name = 'Grace';
  }
</script>

<p>{person.name} lives in {person.address.city} at {person.address.lines.join(', ')}</p>
<p>{scores.join(' ')} makes {total}</p>
<p>{copy ? copy.name : 'no copy'}</p>
<button onclick={rename}>Rename</button>
<button onclick={order}>Order</button>
<button onclick={keep}>Keep</button>
<input bind:value={person.address.city} />
