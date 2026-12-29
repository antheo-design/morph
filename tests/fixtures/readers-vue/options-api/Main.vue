<script>
import Child from './Child.vue'
const LIMIT = 6
export default {
  components: { Child },
  props: { start: { type: Number, default: 0 } },
  emits: ['log'],
  data() {
    return { count: this.start, history: [], draft: { text: '' }, open: false, limit: LIMIT }
  },
  computed: {
    left() { return this.limit - this.count },
    shout: {
      get() { return this.draft.text.toUpperCase() },
      set(v) { this.draft.text = v.toLowerCase() },
    },
  },
  watch: {
    count(now, old) {
      this.history.push(now)
      this.$emit('log', `${old} to ${now}`)
    },
    'draft.text': 'said',
    history: { deep: true, handler(list) { this.$emit('log', `history ${list.length}`) } },
  },
  created() { this.$emit('log', `created ${this.count}`) },
  mounted() {
    this.$emit('log', `mounted ${this.$refs.box.tagName}`)
    this.timer = setInterval(() => { this.open = !this.open }, 900)
  },
  beforeUnmount() { clearInterval(this.timer) },
  methods: {
    add(n) {
      if (this.count + n > this.limit) return
      this.count += n
    },
    said(now) { this.$emit('log', `said ${now}`) },
    async later() {
      this.count = 0
      await this.$nextTick()
      this.$refs.box.focus()
    },
  },
}
</script>

<template>
  <div ref="box" tabindex="-1">
    <Child :step="1" @step="add" /><Child :step="2" label="two" @step="add($event)" />
    <input v-model="draft.text"><input v-model="shout">
    <button @click="later">reset</button>
    <p v-if="left < 3">{{ left }} left</p><p>{{ count }} {{ history.join(',') }} {{ open }}</p>
  </div>
</template>
