<script lang="ts">
import { computed, defineComponent, h, ref, type PropType, type VNodeChild } from 'vue'
import Tag from './tag'

export default defineComponent({
  name: 'TagBoard',
  props: {
    options: { type: Array as PropType<string[]>, default: () => ['red', 'green', 'blue'] },
    bordered: { type: Boolean, default: true },
    onPick: Function as PropType<(value: string) => void>,
  },
  setup(props) {
    const picked = ref<string | null>(null)
    const text = computed(() => picked.value ?? 'nothing')
    const pick = (value: string) => {
      picked.value = picked.value === value ? null : value
      props.onPick?.(value)
    }
    return () =>
      h('div', { class: ['n-board', { 'n-board--bordered': props.bordered }] }, [
        props.options.map((value) => h(Tag, { key: value, checked: picked.value === value, 'onUpdate:checked': () => pick(value) }, { default: () => value, icon: () => (picked.value === value ? 'x' : null) as VNodeChild })),
        h('p', { style: { color: picked.value ?? 'black' } }, text.value),
      ])
  },
})
</script>
