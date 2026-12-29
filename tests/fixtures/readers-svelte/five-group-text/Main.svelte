<script lang="ts">
  let n = $state(1);
  const user = $state({ first: 'Ada', last: 'Byron' });
</script>

<p>
  Hello   {user.first}
  {user.last},
  you have <b>{n}</b> <i>new</i>
  messages .
</p>
<pre>
  kept   as
    written {n}
</pre>
<span> a </span><span>b</span> <span>c</span>
<ul>
  <li>1</li>
  <li>2</li>
</ul>
{n}{n}
{n === 1 ? 'one' : null} &amp; &nbsp; more
<button onclick={() => n++}>+</button>
