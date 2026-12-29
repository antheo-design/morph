<script setup lang="ts">
import { ref } from 'vue'
const emit = defineEmits<{ log: [...parts: unknown[]] }>()
const n = ref(0)
const pad = ref<HTMLElement | null>(null)
const log = (...parts: unknown[]) => emit('log', ...parts)
const send = (event: Event) => { log('gives', pad.value!.dispatchEvent(event)) }
const key = (key: string, more: object = {}) => send(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }))
const mouse = (more: object = {}) => send(new MouseEvent('click', { bubbles: true, cancelable: true, ...more }))
const twice = () => send(new MouseEvent('dblclick', { bubbles: true }))
const both = { focus: () => log('focus'), blur: () => log('blur') }
function plain(e: Event) { log('plain', e.type) }
</script>

<template>
  <div @click="log('outer')" @click.capture="log('capture')" @keydown="log('outer key')">
    <p
      ref="pad"
      @keydown.enter="log('enter')"
      @keydown.esc.prevent="log('esc')"
      @keydown.ctrl.s.prevent.stop="log('save')"
      @keydown.shift.exact="log('shift only')"
      @keydown.page-down="log('page')"
      @keydown.a="log('a')"
      @click.self="log('self')"
      @click.ctrl="log('ctrl')"
      @click.exact="log('exact')"
      @click.once="log('once')"
      @dblclick.stop="log('double')"
    >
      pad
    </p>
    <button @click="key('Enter')">1</button>
    <button @click="key('Escape')">2</button>
    <button @click="key('s', { ctrlKey: true })">3</button>
    <button @click="key('A', { shiftKey: true })">4</button>
    <button @click="key('PageDown')">5</button>
    <button @click.stop="mouse({ ctrlKey: true })">6</button>
    <button @click.stop="mouse()">7</button>
    <button @click="twice">8</button>
    <button @click.stop.prevent>9</button>
    <button @click="n++; log(n)" @focus="plain">10</button>
    <button @click="() => n--" v-on="both">{{ n }}</button>
    <button @click="if (n > 1) { log('more than one'); }">12</button>
    <button @click="[plain($event), log('second')]">13</button>
    <a href="#x" @click.prevent="plain">14</a>
  </div>
</template>
