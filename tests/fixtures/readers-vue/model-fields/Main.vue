<script setup lang="ts">
import { reactive } from 'vue'
const colours = [{ id: 1, name: 'red' }, { id: 2, name: 'blue' }]
const f = reactive({ text: 'a', lazy: '', num: 1 as number | string, trim: '', area: 'x', check: false, yes: 'no', many: ['b'] as string[], pick: 'one', sel: 'b', multi: ['x'] as string[], colour: colours[0].name, set: 2 as number })
</script>

<template>
  <div>
    <input v-model="f.text"><input v-model.lazy="f.lazy"><input v-model.number="f.num"><input type="number" v-model="f.num"><input v-model.trim="f.trim"><textarea v-model="f.area"></textarea>
    <input type="checkbox" v-model="f.check"><input type="checkbox" v-model="f.yes" true-value="yes" false-value="no">
    <input type="checkbox" v-model="f.many" value="a"><input type="checkbox" v-model="f.many" value="b">
    <input type="radio" v-model="f.pick" value="one"><input type="radio" v-model="f.pick" value="two">
    <input type="radio" v-model="f.set" :value="1"><input type="radio" v-model="f.set" :value="2">
    <select v-model="f.sel"><option value="">none</option><option>a</option><option value="b">B</option></select>
    <select v-model="f.multi" multiple><option>x</option><option>y</option></select>
    <select v-model="f.colour"><option v-for="c in colours" :key="c.id">{{ c.name }}</option></select>
    <pre>{{ f }}</pre>
  </div>
</template>
