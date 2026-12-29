import { defineComponent, h } from 'vue'

export default defineComponent({
  name: 'Tag',
  props: { checked: Boolean },
  emits: ['update:checked'],
  setup(props, { emit, slots }) {
    return () =>
      h('button', { class: { 'n-tag': true, 'n-tag--checked': props.checked }, 'aria-pressed': props.checked, onClick: () => emit('update:checked', !props.checked) }, [slots.icon?.(), h('span', null, slots.default?.())])
  },
})
