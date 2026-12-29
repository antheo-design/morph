<template>
  <div :class="containerClass" v-bind="ptm('root')">
    <ul role="tablist">
      <li v-for="(tab, i) of tabs" :key="getKey(tab, i)" role="presentation">
        <a :id="getTabHeaderActionId(i)" role="tab" :tabindex="getTabindex(i)" :aria-selected="isTabActive(i)" :aria-disabled="tab.disabled || undefined" @click="onTabClick($event, tab, i)" @keydown="onTabKeyDown($event, tab, i)">
          <span v-text="tab.header"></span>
        </a>
      </li>
    </ul>
    <div v-for="(tab, i) of tabs" :key="getKey(tab, i)">
      <div v-if="lazy ? isTabActive(i) : true" v-show="lazy ? true : isTabActive(i)" role="tabpanel">{{ tab.content }}</div>
    </div>
    <p>{{ changes }} changes, last {{ lastEvent }}</p>
  </div>
</template>

<script>
export default {
  name: 'TabView',
  emits: ['update:activeIndex', 'tab-change', 'tab-click'],
  props: {
    activeIndex: { type: Number, default: 0 },
    lazy: { type: Boolean, default: false },
    tabs: { type: Array, default: () => [{ header: 'One', content: 'first' }, { header: 'Two', content: 'second', disabled: true }, { header: 'Three', content: 'third' }] },
  },
  data() {
    return { d_activeIndex: this.activeIndex, changes: 0, lastEvent: null }
  },
  watch: {
    activeIndex(newValue) {
      this.d_activeIndex = newValue
    },
    d_activeIndex: { handler() { this.changes++ }, flush: 'post' },
  },
  methods: {
    ptm(key) { return { 'data-section': key } },
    getKey(tab, i) { return tab.key || i },
    isTabActive(i) { return this.d_activeIndex === i },
    getTabHeaderActionId(i) { return `tab_${i}_header` },
    getTabindex(i) { return this.isTabActive(i) ? 0 : -1 },
    onTabClick(event, tab, i) {
      this.changeActiveIndex(event, tab, i)
      this.$emit('tab-click', i)
    },
    onTabKeyDown(event, tab, i) {
      switch (event.code) {
        case 'ArrowRight':
          this.move(event, i, 1)
          break
        case 'ArrowLeft':
          this.move(event, i, -1)
          break
        case 'Home':
          this.changeActiveIndex(event, this.tabs[0], 0)
          event.preventDefault()
          break
        default:
          break
      }
    },
    move(event, i, by) {
      for (let n = i + by; n >= 0 && n < this.tabs.length; n += by) {
        if (!this.tabs[n].disabled) {
          this.changeActiveIndex(event, this.tabs[n], n)
          break
        }
      }
      event.preventDefault()
    },
    changeActiveIndex(event, tab, i) {
      if (!tab.disabled && this.d_activeIndex !== i) {
        this.d_activeIndex = i
        this.lastEvent = event.type
        this.$emit('update:activeIndex', i)
        this.$emit('tab-change', i)
      }
    },
  },
  computed: {
    containerClass() { return ['p-tabview p-component', { 'p-tabview-lazy': this.lazy }] },
  },
}
</script>
