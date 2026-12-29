import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { At } from '../../../src/form/types.js';
import { readVue } from '../../../src/readers/vue/index.js';
import { fileOf } from './file-of.js';

/**
 * What has no exact place in the form is reported where it stands and never read as something close to it. Each case
 * says what is reported and which piece of the file the report points at.
 */
interface Refusal {
  code: string;
  view?: string;
  files?: Record<string, string>;
  /** the code of the report, and the source it covers */
  lost: Record<string, string>;
}

const CASES: Record<string, Refusal> = {
  // time and order
  'a watcher that runs in the middle of the write': {
    code: `import { ref, watch } from 'vue'\nconst n = ref(0)\nwatch(n, () => {}, { flush: 'sync' })`,
    lost: { 'vue-watch-sync': `watch(n, () => {}, { flush: 'sync' })` },
  },
  'a watcher made in onMounted that looks at the page: only its first run finds it as the change left it': {
    code: `import { onMounted, ref, watch } from 'vue'\nconst n = ref(0)\nconst el = ref<HTMLElement | null>(null)\nonMounted(() => { watch(n, () => el.value?.focus(), { immediate: true }) })`,
    view: '<p ref="el" @click="n++">{{ n }}</p>',
    lost: { 'vue-watch-timing': 'watch(n, () => el.value?.focus(), { immediate: true })' },
  },
  'the same for one that follows what it reads': {
    code: `import { onMounted, ref, watchEffect } from 'vue'\nconst n = ref(0)\nonMounted(() => { watchEffect(() => { document.title = String(n.value) }) })`,
    view: '<p @click="n++">{{ n }}</p>',
    lost: { 'vue-watch-timing': 'watchEffect(() => { document.title = String(n.value) })' },
  },
  'code that waits while the component is set up': { code: `const data = await load()\nasync function load() { return 1 }`, view: '<p>{{ data }}</p>', lost: { 'vue-async-setup': 'data = await load()' } },
  'a watcher that does not look inside, over a value changed inside': {
    code: `import { ref, watch } from 'vue'\nconst user = ref({ name: 'a' })\nwatch(user, () => {})`,
    view: `<button @click="user.name = 'b'" />`,
    lost: { 'vue-watch-shallow': 'watch(user, () => {})' },
  },
  'code followed by Vue that only names a list which is changed from inside': {
    code: `import { ref, watchEffect } from 'vue'\nconst emit = defineEmits(['dirty'])\nconst rows = ref([1])\nwatchEffect(() => { rows.value; emit('dirty') })`,
    view: '<button @click="rows.push(2)">{{ rows.length }}</button>',
    lost: { 'vue-watch-shallow': `watchEffect(() => { rows.value; emit('dirty') })` },
  },
  'a date in a ref, which Vue does not look into': {
    code: `import { ref } from 'vue'\nconst day = ref(new Date(0))\nconst n = ref(0)`,
    view: '<button @click="day.setFullYear(2000)">{{ day.getFullYear() }} {{ n }}</button><button @click="n++">n</button>',
    lost: { 'vue-silent-change': 'day.setFullYear(2000)' },
  },
  'a ref compared with an object of the file, which it never is': {
    code: `import { ref } from 'vue'\nconst TABS = [{ id: 'a' }, { id: 'b' }]\nconst active = ref(TABS[0])`,
    view: '<button v-for="tab in TABS" :key="tab.id" :aria-selected="active === tab" @click="active = tab">{{ tab.id }}</button>',
    lost: { 'vue-state-identity': 'active === tab' },
  },
  'a class named before a spread that may have one, of which only the last counts': {
    code: 'defineOptions({ inheritAttrs: false })',
    view: `<p><b v-bind="{ class: 'mine', ...$attrs }">x</b></p>`,
    lost: { 'vue-bind-over': '...$attrs' },
  },
  'a text worked out for a prop that is on or off': {
    code: `import { ref } from 'vue'\nimport Child from './Child.vue'\nconst texts = ref(['', 'a'])`,
    view: '<Child :on="texts.join()" />',
    files: { 'Child.vue': '<script setup>\ndefineProps({ on: Boolean })\n</script>\n<template><p>{{ on }}</p></template>' },
    lost: { 'vue-boolean-text': ':on="texts.join()"' },
  },
  'the same through a computed that finds the object': {
    code: `import { computed, ref, watch } from 'vue'\nconst rows = ref([{ id: 1, done: false }])\nconst first = computed(() => rows.value.find((r) => r.id === 1))\nwatch(first, () => {})`,
    view: '<button v-for="r in rows" :key="r.id" @click="r.done = true" />',
    lost: { 'vue-watch-shallow': 'watch(first, () => {})' },
  },
  'a deep watcher that compares with the value from before': {
    code: `import { ref, watch } from 'vue'\nconst user = ref({ name: 'a' })\nwatch(user, (now, before) => console.log(now.name === before.name), { deep: true })`,
    view: `<button @click="user.name = 'b'" />`,
    lost: { 'vue-watch-old': 'watch(user, (now, before) => console.log(now.name === before.name), { deep: true })' },
  },
  'a watcher over a list made anew, which a change it does not read would wake': {
    code: `import { ref, watch } from 'vue'\nconst rows = ref([{ id: 1, done: false, note: '' }])\nwatch(() => rows.value.filter((r) => r.done), () => {})`,
    view: `<button v-for="r in rows" :key="r.id" @click="r.note = 'x'" />`,
    lost: { 'vue-watch-made': 'watch(() => rows.value.filter((r) => r.done), () => {})' },
  },
  'onBeforeUpdate, which sees the page before the change': { code: `import { onBeforeUpdate } from 'vue'\nonBeforeUpdate(() => {})`, lost: { 'vue-before-update': 'onBeforeUpdate(() => {})' } },
  'a computed that looks at its value from before': {
    code: `import { computed, ref } from 'vue'\nconst n = ref(0)\nconst most = computed((old) => Math.max(n.value, old ?? 0))`,
    view: '<p>{{ most }}</p>',
    lost: { 'vue-computed-previous': 'most = computed((old) => Math.max(n.value, old ?? 0))' },
  },
  // the page
  'a property of an element that no attribute stands for': { code: 'const n = 1', view: '<input :selection-start.camel.prop="n">', lost: { 'vue-dom-property': ':selection-start.camel.prop="n"' } },
  'text that makes a new line element of every line break': { code: `const lines = 'two lines'`, view: '<p :innerText="lines" />', lost: { 'vue-dom-property': ':innerText="lines"' } },
  // state that others have too
  'an object the parent has, changed from inside': {
    code: `const props = defineProps<{ user: { name: string } }>()`,
    view: `<button @click="user.name = 'b'">{{ props.user.name }}</button>`,
    lost: { 'vue-prop-changed': `user.name = 'b'` },
  },
  'an injected value written by who takes it': {
    code: `import { inject } from 'vue'\nconst theme = inject('theme')\nconst dark = () => { theme.value = 'dark' }`,
    view: '<button @click="dark" />',
    files: { 'Up.vue': `<script setup>\nimport { provide, ref } from 'vue'\nprovide('theme', ref('light'))\n</script>\n<template><slot /></template>` },
    lost: { 'vue-write-refused': `theme.value = 'dark'` },
  },
  'two cells that share one object, and a change inside it': {
    code: `import { ref } from 'vue'\nconst rows = ref([{ id: 1, done: false }])\nconst picked = ref(rows.value[0])`,
    view: '<button @click="picked.done = true">{{ rows[0].done }}</button>',
    lost: { 'vue-shared-change': 'picked.done = true' },
  },
  'a shallowRef changed inside, which Vue does not notice': {
    code: `import { shallowRef } from 'vue'\nconst user = shallowRef({ name: 'a' })`,
    view: `<button @click="user.name = 'b'">{{ user.name }}</button>`,
    lost: { 'vue-silent-change': `user.name = 'b'` },
  },
  'a plain variable the template reads after it changed': {
    code: 'let n = 0\nconst up = () => { n++ }',
    view: '<button @click="up">{{ n }}</button>',
    lost: { 'vue-let-in-template': 'n = 0' },
  },
  'the element of another component, reached through its instance': {
    code: `import { useTemplateRef } from 'vue'\nimport Child from './Child.vue'\nconst child = useTemplateRef('child')\nconst go = () => child.value?.$el.focus()`,
    view: '<div><Child ref="child" /><button @click="go" /></div>',
    files: { 'Child.vue': '<script setup>\nconst focus = () => {}\ndefineExpose({ focus })\n</script>\n<template><p>a</p></template>' },
    lost: { 'vue-instance-member': 'child.value?.$el.focus' },
  },
  'a method that another component does not expose': {
    code: `import { ref } from 'vue'\nimport Child from './Child.vue'\nconst child = ref()\nconst go = () => child.value.close()`,
    view: '<div><Child ref="child" /><button @click="go" /></div>',
    files: { 'Child.vue': '<script setup>\nconst close = () => {}\n</script>\n<template><p>a</p></template>' },
    lost: { 'vue-instance-member': 'child.value.close' },
  },
  // code that sets something up and cannot be seen
  'a composable of a package': {
    code: "import { useMouse } from '@vueuse/core'\nconst { x } = useMouse()",
    view: '<p>{{ x }}</p>',
    lost: { 'vue-package-composable': '{ x } = useMouse()' },
  },
  'a function of a package for Vue that sets up a listener though its name does not say so': {
    code: "import { onClickOutside } from '@vueuse/core'\nimport { ref } from 'vue'\nconst el = ref<HTMLElement | null>(null)\nonClickOutside(el, () => {})",
    view: '<p ref="el" />',
    lost: { 'vue-package-composable': 'onClickOutside(el, () => {})' },
  },
  'the context of a package, whose values may be refs': {
    code: "import { injectDialogRootContext } from 'reka-ui'\nconst root = injectDialogRootContext()",
    view: '<p>{{ root.open.value }}</p>',
    lost: { 'vue-package-composable': 'root = injectDialogRootContext()' },
  },
  // props whose names are in a package
  'props of a package that go to one element, while attributes go to another': {
    code: "import { DialogContent, DialogPortal, useForwardProps, type DialogContentProps } from 'reka-ui'\nconst props = defineProps<DialogContentProps & { class?: string }>()\nconst forwarded = useForwardProps(props)",
    view: '<DialogPortal><DialogContent v-bind="forwarded"><slot /></DialogContent></DialogPortal>',
    lost: { 'vue-props-open': 'DialogContentProps' },
  },
  'props of a package that nothing hands on': {
    code: "import { DialogContent, type DialogContentProps } from 'reka-ui'\ndefineProps<DialogContentProps>()",
    view: '<DialogContent><slot /></DialogContent>',
    lost: { 'vue-props-open': 'DialogContentProps' },
  },
  'props of a package given to code that may ask for any of them': {
    code: "import { DialogContent, type DialogContentProps } from 'reka-ui'\nconst props = defineProps<DialogContentProps>()\nconst names = () => console.log(props)",
    view: '<DialogContent v-bind="props" @click="names"><slot /></DialogContent>',
    lost: { 'vue-props-open': 'DialogContentProps' },
  },
  'an attribute that a prop of a package may be, written after them': {
    code: "import { SelectContent, type SelectContentProps } from 'reka-ui'\nconst props = defineProps<SelectContentProps>()",
    view: '<SelectContent v-bind="props" position="popper"><slot /></SelectContent>',
    lost: { 'vue-open-order': 'position="popper"' },
  },
  'events of a package that nothing hands on': {
    code: "import { DialogRoot, type DialogRootEmits } from 'reka-ui'\nconst emit = defineEmits<DialogRootEmits>()",
    view: `<DialogRoot><button @click="emit('update:open', false)" /></DialogRoot>`,
    lost: { 'vue-emits-open': 'DialogRootEmits' },
  },
  'useVModel that copies the value it is given': {
    code: "import { useVModel } from '@vueuse/core'\nconst props = defineProps<{ open?: boolean }>()\nconst emit = defineEmits<{ 'update:open': [open: boolean] }>()\nconst open = useVModel(props, 'open', emit, { clone: true })",
    view: '<button @click="open = !open" />',
    lost: { 'vue-package-composable': 'open = useVModel(props, \'open\', emit, { clone: true })' },
  },
  'a composable that other code makes': {
    code: "import { useCart } from './cart'\nconst cart = useCart()",
    view: '<p>{{ cart }}</p>',
    files: { 'cart.ts': "import { ref } from 'vue'\nconst make = (start: number) => () => { const n = ref(start); return n }\nexport const useCart = make(1)" },
    lost: { 'vue-package-composable': 'cart = useCart()' },
  },
  'a composable called in the middle of other code': {
    code: "import { ref } from 'vue'\nconst useN = () => ref(1)\nconst all = [useN(), useN()]",
    view: '<p>{{ all.length }}</p>',
    lost: { 'vue-composable-place': 'useN()' },
  },
  'a value of a context nothing tells the parts of, read as a ref': {
    code: "import { inject } from 'vue'\nconst menu = inject('menu')",
    view: '<p>{{ menu.open.value }}</p>',
    lost: { 'vue-inject-type': 'menu.open.value' },
  },
  'the key of a context used as a value': {
    code: "<script lang=\"ts\">\nimport type { InjectionKey } from 'vue'\nexport const menuKey: InjectionKey<number> = Symbol('menu')\n</script>\n<script setup lang=\"ts\">\nimport { provide } from 'vue'\nprovide(menuKey, 1)\nconsole.log(menuKey)\n</script>\n<template><p /></template>",
    lost: { 'vue-key-as-value': 'menuKey' },
  },
  'a context whose key each component makes for itself': {
    code: "import { provide } from 'vue'\nconst key = Symbol('menu')\nprovide(key, 1)",
    lost: { 'vue-provide-key': 'provide(key, 1)' },
  },
  'a context taken apart, with the rest of it': {
    code: "import { inject } from 'vue'\nconst { open, ...others } = inject('menu')",
    view: '<p>{{ open }}{{ others }}</p>',
    files: { 'Menu.vue': "<script setup>\nimport { provide, ref } from 'vue'\nconst open = ref(true)\nconst size = ref(1)\nprovide('menu', { open, size })\n</script>\n<template><slot /></template>" },
    lost: { 'vue-setup-pattern': "{ open, ...others } = inject('menu')" },
  },
  // refs that go from one piece of code to another
  'a list a composable was given and changes from inside': {
    code: "import { ref, type Ref } from 'vue'\nfunction useAdd(list: Ref<string[]>) { const n = ref(0); return () => { list.value.push(String(n.value)) } }\nconst list = ref<string[]>([])\nconst add = useAdd(list)",
    view: '<p @click="add">{{ list }}</p>',
    lost: { 'vue-given-changed': 'list.value.push(String(n.value))' },
  },
  'a ref a composable writes, which cannot be written': {
    code: "import { computed, ref } from 'vue'\nfunction useNext(at) { const by = ref(1); return () => { at.value += by.value } }\nconst last = computed(() => 3)\nconst next = useNext(last)",
    view: '<p @click="next" />',
    lost: { 'vue-given-ref': 'last' },
  },
  'a parameter without a type, given something nobody knows': {
    code: "import { computed } from 'vue'\nimport { size } from 'sizes'\nfunction useHalf(of) { return computed(() => of.value / 2) }\nconst half = useHalf(size)",
    view: '<p>{{ half }}</p>',
    lost: { 'vue-param-kind': 'of.value' },
  },
  'what may be a function, with a default beside it': {
    code: "import { computed, ref, toRef, type MaybeRefOrGetter } from 'vue'\nfunction useOff(o: { off?: MaybeRefOrGetter<boolean> }) { const off = toRef(o.off ?? true); const on = computed(() => !off.value); return { on } }\nconst wide = ref(false)\nconst { on } = useOff({ off: () => wide.value })",
    view: '<p>{{ on }}</p>',
    lost: { 'vue-ref-as-value': 'o.off' },
  },
  'a default beside a ref that may hold undefined': {
    code: "import { ref, toRef, type MaybeRefOrGetter } from 'vue'\nfunction useSize(o: { size?: MaybeRefOrGetter<number | undefined> }) { const { size = 1 } = o; return { size: toRef(size) } }\nconst wide = ref<number>()\nconst { size } = useSize({ size: () => wide.value })",
    view: '<p>{{ size }}</p>',
    lost: { 'vue-ref-default': '{ size = 1 } = o' },
  },
  'the same in the list of parameters': {
    code: "import { ref, toRef, type MaybeRefOrGetter } from 'vue'\nfunction useSize({ size = 1 }: { size?: MaybeRefOrGetter<number | undefined> }) { return { size: toRef(size) } }\nconst wide = ref<number>()\nconst { size } = useSize({ size: () => wide.value })",
    view: '<p>{{ size }}</p>',
    lost: { 'vue-ref-default': 'size = 1' },
  },
  'a default for a parameter that may be a ref': {
    code: "import { ref, toRef } from 'vue'\nfunction useSize(size = 1) { const now = toRef(size); return { now } }\nconst wide = ref()\nconst { now } = useSize(() => wide.value)",
    view: '<p>{{ now }}</p>',
    lost: { 'vue-ref-default': 'size = 1' },
  },
  'a ref of a package': {
    code: "import { size } from 'sizes'\nconst grow = () => { size.value++ }",
    view: '<p @click="grow" />',
    lost: { 'vue-package-ref': 'size.value' },
  },
  'a parameter that is a ref in one call and no ref in another': {
    code: "import { computed, ref } from 'vue'\nfunction useHalf(size) { return computed(() => size.value / 2) }\nconst half = useHalf(ref(1))\nconst other = useHalf({ value: 2 })",
    view: '<p>{{ half }}{{ other }}</p>',
    lost: { 'vue-given-apart': 'size', 'vue-param-kind': 'size.value' },
  },
  // elements
  'a component in a ref that the view follows': {
    code: "import { ref } from 'vue'\nimport Field from './Field.vue'\nconst field = ref(null)",
    view: '<div><Field ref="field" /><button :disabled="!field" /></div>',
    files: { 'Field.vue': '<script setup>defineExpose({ clear() {} })</script><template><input></template>' },
    lost: { 'vue-element-followed': 'field' },
  },
  'a watched element that another one takes the place of': {
    code: "import { ref, watch } from 'vue'\ndefineProps<{ wide: boolean }>()\nconst el = ref<HTMLElement | null>(null)\nwatch(el, () => {})",
    view: '<h2 v-if="wide" ref="el" /><h3 v-else ref="el" />',
    lost: { 'vue-ref-passed-on': 'el = ref<HTMLElement | null>(null)' },
  },
  'elements of a list put in a ref of an object': {
    code: "import { ref } from 'vue'\nconst form = { fields: ref(null) }",
    view: '<p v-for="n in 3" :key="n" :ref="form.fields" />',
    lost: { 'vue-ref-in-list': ':ref="form.fields"' },
  },
  'an element of whichever component calls': {
    code: "import { useTemplateRef } from 'vue'\nfunction usePanel() { const panel = useTemplateRef('panel'); return panel }\nconst panel = usePanel()",
    view: '<p @click="panel?.focus()" />',
    lost: { 'vue-template-ref': "panel = useTemplateRef('panel')" },
  },
  'an object given to a child once and changed inside': {
    code: "import { provide, ref } from 'vue'\nconst user = ref({ name: 'a' })\nprovide('user', user.value)",
    view: "<button @click=\"user.name = 'b'\"><slot /></button>",
    lost: { 'vue-shared-change': "user.name = 'b'" },
  },
  // the template
  'a slot whose name is worked out': { code: 'defineProps<{ name: string }>()', view: '<p><slot :name="name" /></p>', lost: { 'vue-dynamic-slot': ':name="name"' } },
  'a directive of the project': { code: `const vFocus = { mounted: (el: HTMLElement) => el.focus() }`, view: '<input v-focus>', lost: { 'vue-custom-directive': 'v-focus' } },
  'an event whose name is worked out': { code: 'defineProps<{ name: string }>()', view: '<p @[name]="() => {}" />', lost: { 'vue-dynamic-event': '@[name]="() => {}"' } },
  'a component no file imports': { code: '', view: '<p><AppIcon name="x" /></p>', lost: { 'vue-global-component': '<AppIcon name="x" />' } },
  'a template in another language': { code: '<template lang="pug">\np hello\n</template>', lost: { 'vue-template-language': '\np hello\n' } },
  // the file
  'a style with values of the component': {
    code: `<script setup>const c = 'red'</script><template><p>a</p></template><style>p { color: v-bind(c) }</style>`,
    lost: { 'vue-style-bind': 'p { color: v-bind(c) }' },
  },
  'a style whose class names are made while building': {
    code: `<template><p :class="$style.a">a</p></template><style module>.a { color: red }</style>`,
    lost: { 'vue-unknown-name': '$style', 'vue-style-module': '.a { color: red }' },
  },
  'a block for a tool of the project': { code: '<template><p>a</p></template><i18n>{}</i18n>', lost: { 'vue-custom-block': '{}' } },
  'an option that mixes other components in': {
    code: `<script>\nimport { sizes } from './sizes'\nexport default { mixins: [sizes] }\n</script><template><p>a</p></template>`,
    lost: { 'vue-option': 'mixins: [sizes]' },
  },
  'a function of Vue the form has nothing for': {
    code: `import { getCurrentInstance } from 'vue'\nconst me = getCurrentInstance()`,
    view: '<p>{{ me.uid }}</p>',
    lost: { 'vue-api': 'getCurrentInstance()' },
  },
};

function sliceOf(code: string, at: At): string {
  const starts = [0];
  for (const line of code.split('\n')) starts.push(starts.at(-1)! + line.length + 1);
  return code.slice(starts[at.line - 1]! + at.column, starts[at.endLine - 1]! + at.endColumn);
}

for (const [what, c] of Object.entries(CASES)) {
  test(`reported: ${what}`, () => {
    const code = fileOf(c);
    const { unread } = readVue({ file: 'Main.vue', code, files: new Map(Object.entries({ ...c.files, 'Main.vue': code })) });
    assert.deepEqual(Object.fromEntries(unread.map((u) => [u.code, sliceOf(code, u.at)])), c.lost);
    for (const u of unread) assert.match(u.message, /^[A-Z<$\w].*\.$/s, u.message);
  });
}

test('reported: state outside any component, shared by all that use it', () => {
  const code = `import { ref } from 'vue'\nconst count = ref(0)\nexport const useCount = () => count`;
  const { unread } = readVue({ file: 'count.ts', code, files: new Map([['count.ts', code]]) });
  assert.deepEqual(unread.map((u) => [u.code, sliceOf(code, u.at)])[0], ['vue-shared-state', 'count = ref(0)']);
});
