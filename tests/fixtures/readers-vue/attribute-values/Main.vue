<script setup lang="ts">
import { ref } from 'vue'
const n = ref(0)
const key = ref('title')
const inner = ref('<i>x</i>')
const size = ref({ width: 10, height: 0 })
</script>
<template>
  <button @click="n++" :title="key">{{ n }}</button>
  <button @click="key = key === 'title' ? 'lang' : 'title'">{{ key }}</button>
  <div :innerHTML.prop="inner" />
  <input :value.prop="n" :maxlength="n + 5" :spellcheck="false" :draggable="n > 1" contenteditable="false">
  <p :style="[{ color: n > 1 ? 'red' : '' }, size.width > 5 && { marginTop: '4px' }, 'padding: 2px']" :class="[n % 2 ? 'odd' : 'even', n > 2 && 'big', ['in', { deep: n === 1 }]]">p</p>
  <p :style="{ '--gap': n + 'px', lineHeight: 1.5, zIndex: n }" :class="{ [`at-${n}`]: true, 'two words': n > 1 }">q</p>
  <svg :view-box.camel="`0 0 ${n} 10`"><g :fill-opacity="n / 10" /></svg>
  <a :href="undefined" download :target="n > 1 ? '_blank' : null">a</a>
  <details :open="n > 0"><summary>s</summary></details>
  <progress :value="n" max="10" /><meter :value="n" min="0" max="9"></meter>
  <video muted :controls="n > 1" playsinline></video>
</template>
