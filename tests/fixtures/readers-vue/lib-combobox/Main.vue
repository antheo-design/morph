<script setup lang="ts">
import { computed, nextTick, reactive, ref, useTemplateRef, watch, watchEffect } from 'vue'

interface Person { id: number; name: string; team: string }
const people: Person[] = [
  { id: 1, name: 'Ada', team: 'maths' },
  { id: 2, name: 'Alan', team: 'maths' },
  { id: 3, name: 'Grace', team: 'navy' },
]
const emit = defineEmits(['select'])
const query = ref('')
const state = reactive({ open: false, active: 0 })
const selected = ref<Person | null>(null)
const field = useTemplateRef<HTMLInputElement>('field')
const found = computed(() => {
  const q = query.value.trim().toLowerCase()
  return q ? people.filter((p) => p.name.toLowerCase().includes(q)) : people
})
const groups = computed(() => {
  const out: Record<string, Person[]> = {}
  for (const p of found.value) (out[p.team] ??= []).push(p)
  return out
})
const activeId = computed(() => (state.open && found.value[state.active] ? `option-${found.value[state.active]!.id}` : undefined))

watch(query, () => { state.active = 0 })
watchEffect(() => { if (state.active >= found.value.length) state.active = Math.max(0, found.value.length - 1) })

function choose(person: Person | undefined) {
  if (!person) return
  selected.value = person
  query.value = person.name
  state.open = false
  emit('select', person.id)
  nextTick(() => field.value?.focus())
}
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    if (!state.open) state.open = true
    else state.active = (state.active + 1) % found.value.length
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    state.active = (state.active - 1 + found.value.length) % found.value.length
  } else if (e.key === 'Enter') choose(found.value[state.active])
  else if (e.key === 'Escape') state.open = false
}
</script>

<template>
  <div class="combobox">
    <input ref="field" v-model="query" role="combobox" :aria-expanded="state.open" :aria-activedescendant="activeId" @keydown="onKeydown" @focus="state.open = true">
    <ul v-if="state.open && found.length" role="listbox">
      <template v-for="(members, team) in groups" :key="team">
        <li role="presentation">{{ team }}</li>
        <li v-for="p in members" :id="`option-${p.id}`" :key="p.id" role="option" :aria-selected="p.id === selected?.id" :class="{ active: found[state.active]?.id === p.id }" @click="choose(p)" @mousemove="state.active = found.indexOf(p)">{{ p.name }}</li>
      </template>
    </ul>
    <p v-else-if="state.open">Nothing found for "{{ query }}"</p>
    <output>{{ selected }}</output>
  </div>
</template>
