import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkForm } from '../../../src/form/check.js';
import { unitText } from '../../../src/form/text.js';
import { readVue } from '../../../src/readers/vue/index.js';
import { fileOf } from './file-of.js';

/**
 * What single pieces of Vue mean, each as its documentation says it. `has`: lines of the printed form, wherever they
 * stand; `not`: text that must be nowhere in it. The behaviour of all of it together is tested in behaviour.test.ts.
 */
interface Case {
  /** the script of a `<script setup lang="ts">`, or a whole file when it starts with `<` */
  code: string;
  /** what is inside `<template>` */
  view?: string;
  files?: Record<string, string>;
  has?: string[];
  not?: string[];
  trusted?: string[];
}

const CASES: Record<string, Case> = {
  // props
  'props by type, with defaults: a boolean that is not given is false': {
    code: `const props = withDefaults(defineProps<{ open?: boolean; size?: number; label: string; tags?: string[] }>(), { size: 2, tags: () => ['a'] })`,
    view: '<p :title="label">{{ props.size }}</p>',
    has: ['prop open?: boolean = false', 'prop size?: number = 2', 'prop label: string', "const defaultTags: string[] = ['a'];", 'prop tags?: string[] = defaultTags', '<p title={label}>', '{size}'],
  },
  'a boolean without a type for its default stays undefined when told so': {
    code: 'const { open = undefined, size = 3 } = defineProps<{ open?: boolean; size?: number }>()',
    view: '<p :hidden="open">{{ size }}</p>',
    has: ['prop size?: number = 3'],
    not: ['open?: boolean = false'],
  },
  'props as an object of their types': {
    code: `defineProps({ size: { type: Number, default: 4 }, name: { type: String, required: true }, on: Boolean, list: { type: Array as PropType<string[]>, default: () => [] } })\nimport type { PropType } from 'vue'`,
    view: '<p>{{ name }}{{ size }}{{ on }}{{ list.length }}</p>',
    has: ['prop size?: number = 4', 'prop name: string', 'prop on?: boolean = false', 'const defaultList: string[] = [];', 'prop list?: string[] = defaultList', '{name}', '{size}', '{$text(on)}', '{list.length}'],
  },
  'a text written as code is that text': { code: 'const a = 1', view: `<p>a{{ ' ' }}<b>{{ 'Save' }}</b></p>`, has: ['{"Save"}', '{" "}'] },
  'a list written in the template for a component is made again on every draw, which is said': {
    code: `import Child from './Child.vue'`,
    view: `<Child :list="['a']" />`,
    files: { 'Child.vue': '<script setup lang="ts">\ndefineProps<{ list: string[] }>()\n</script>\n<template><p>{{ list.length }}</p></template>' },
    trusted: ['vue-made-again'],
  },
  'code followed by Vue that goes through a list runs for more changes than in Vue, which is said': {
    code: `import { ref, watchEffect } from 'vue'\nconst rows = ref([{ n: 1, done: false }])\nwatchEffect(() => { for (const r of rows.value) console.log(r.n) })`,
    view: '<button @click="rows[0].done = true">{{ rows.length }}</button>',
    trusted: ['vue-watch-through'],
  },
  'what a prop declared as a boolean is given as a text': {
    code: `import Child from './Child.vue'`,
    view: '<Child on="" off="off" name="name" />',
    files: { 'Child.vue': '<script setup lang="ts">\ndefineProps<{ on?: boolean; off?: boolean; name?: string }>()\n</script>\n<template><p>{{ name }}{{ on }}{{ off }}</p></template>' },
    has: ['<Child on={true} off={true} name="name" />'],
  },
  'props as a list of names': { code: "const props = defineProps(['a', 'bC'])", view: '<p>{{ a }}{{ props.bC }}</p>', has: ['prop a?', 'prop bC?', '{$text(a)}', '{$text(bC)}'] },
  // wrappers around the parts of a library
  'props of a package go to the root with the attributes, and the ones named here stand on their own': {
    code: "import { reactiveOmit } from '@vueuse/core'\nimport { Label, useForwardProps, type LabelProps } from 'reka-ui'\nconst props = defineProps<LabelProps & { class?: string; busy?: boolean }>()\nconst forwarded = useForwardProps(reactiveOmit(props, 'class'))",
    view: '<Label v-bind="forwarded" :class="props.class"><slot /></Label>',
    has: ['import { Label } from "reka-ui"', 'component Main (exported, only as the default)', 'prop className?: string', 'prop busy?: boolean', 'undeclared attributes go to the root', '<Label busy={busy} className={className}>'],
    not: ['$open', 'reactiveOmit', 'useForwardProps', 'busy?: boolean = false'],
  },
  'with attributes handed on by name they stand where those are': {
    code: "import { DialogContent, DialogPortal, useForwardPropsEmits, type DialogContentEmits, type DialogContentProps } from 'reka-ui'\ndefineOptions({ inheritAttrs: false })\nconst props = defineProps<DialogContentProps>()\nconst emits = defineEmits<DialogContentEmits>()\nconst forwarded = useForwardPropsEmits(props, emits)",
    view: '<DialogPortal><DialogContent class="box" v-bind="{ ...forwarded, ...$attrs }"><slot /></DialogContent></DialogPortal>',
    has: ['rest attrs', '<DialogContent className="box" {...$merge(attrs)}>'],
    not: ['$open', 'undeclared attributes'],
  },
  'a prop of a package that is read by name is a prop like any other': {
    code: "import { Separator, type SeparatorProps } from 'reka-ui'\nconst props = withDefaults(defineProps<SeparatorProps>(), { orientation: 'vertical' })",
    view: '<Separator v-bind="props" :data-way="orientation" :data-real="!props.decorative" />',
    has: [`prop orientation?: SeparatorProps["orientation"] = 'vertical'`, 'prop decorative?: SeparatorProps["decorative"]', 'data-way={orientation}', 'data-real={!decorative}'],
    trusted: ['vue-prop-type', 'vue-open-switch'],
  },
  'a component named like the part it draws keeps its name, and the part gives way': {
    code: "import { Main, type MainProps } from 'some-parts'\ndefineProps<{ label: string }>()\nconst kind: typeof Main = Main",
    view: '<Main :title="label"><Main.Item :of="kind" /></Main>',
    has: ['import { Main as MainPrimitive } from "some-parts"', '<MainPrimitive title={label}>', '<MainPrimitive.Item'],
  },
  'useVModel is a value of its own that follows the prop': {
    code: "import { useVModel } from '@vueuse/core'\nconst props = defineProps<{ open?: boolean; start?: boolean }>()\nconst emit = defineEmits<{ 'update:open': [open: boolean] }>()\nconst open = useVModel(props, 'open', emit, { passive: true, defaultValue: props.start })",
    view: '<button @click="open = !open">{{ open }}</button>',
    has: ['effect before-update [open]', 'on:click={() => $write(open2, !open2)}', 'onOpenChange?.(value)'],
    not: ['useVModel'],
  },
  // events
  'events by type: each is a prop that is called when the parent gave it': {
    code: `const emit = defineEmits<{ save: [id: number, name?: string]; (e: 'close'): void }>()`,
    view: `<button @click="emit('save', 1)">s</button>`,
    has: ['on:click={() => onSave?.(1)}'],
  },
  'an event of a model has the name React gives it': {
    code: `const emit = defineEmits(['update:open', 'update:modelValue', 'item-picked'])`,
    view: `<button @click="emit('update:open', true)" @focus="emit('update:modelValue', 1)" @blur="$emit('item-picked')" />`,
    has: ['on:click={() => onOpenChange?.(true)}', 'on:focus={() => onModelValueChange?.(1)}', 'on:blur={() => onItemPicked?.()}'],
  },
  // state
  'a ref is state, read by its name and written through its cell': {
    code: `import { ref } from 'vue'\nconst n = ref(0)\nconst up = () => { n.value++ }`,
    view: '<button @click="n += 2" @focus="up">{{ n }}</button>',
    has: ['cell n = 0', '$write(n, $latest(n) + 1);', 'on:click={() => $write(n, $latest(n) + 2)}', '{n}'],
  },
  'a change inside a ref gives it a changed copy': {
    code: `import { ref } from 'vue'\nconst user = ref({ name: 'a', at: { x: 1 } })\nconst list = ref([1])`,
    view: '<button @click="user.at.x = 2; list.push(3)">{{ user.at.x }}{{ list.length }}</button>',
    has: ['$write(list, [...$latest(list), 3]);', '...$latest(user).at,', 'x: 2'],
  },
  'a computed is worked out from what it reads': {
    code: `import { computed, ref } from 'vue'\nconst n = ref(1)\nconst double = computed(() => n.value * 2)`,
    view: '<p>{{ double }}</p>',
    has: ['derived memo double = n * 2', '{double}'],
  },
  'a computed that can be written calls its setter': {
    code: `import { computed, ref } from 'vue'\nconst n = ref(1)\nconst half = computed({ get: () => n.value / 2, set: (v) => { n.value = v * 2 } })`,
    view: '<button @click="half = 4">{{ half }}</button>',
    has: ['derived memo half = n / 2', '$write(n, v * 2);', 'on:click={() => setHalf(4)}'],
  },
  'the fields of a reactive object are cells of their own while nobody has the object': {
    code: `import { reactive } from 'vue'\nconst form = reactive({ name: '', size: 1 })`,
    view: '<button @click="form.size++">{{ form.name }}</button>',
    has: ["cell name = ''", 'cell size = 1', '$write(size, $latest(size) + 1)', '{name}'],
  },
  'a reactive object that is handed on is one cell': {
    code: `import { reactive } from 'vue'\nconst form = reactive({ name: '', size: 1 })\nconst send = () => console.log(form)`,
    view: '<button @click="form.size++" @focus="send">{{ form.name }}</button>',
    has: ['cell form = {', '...$latest(form),', 'size: $latest(form).size + 1', '{form.name}'],
  },
  'toRefs and toRef give the places themselves': {
    code: `import { reactive, toRef, toRefs } from 'vue'\nconst form = reactive({ name: 'a', size: 1 })\nconst { name } = toRefs(form)\nconst size = toRef(form, 'size')\nconst grow = () => { size.value = 5 }`,
    view: '<button @click="grow">{{ name }}{{ size }}</button>',
    has: ['$write(size, 5);', '{name}', '{size}'],
  },
  // watchers
  'a watcher waits for the first change': {
    code: `import { ref, watch } from 'vue'\nconst n = ref(0)\nwatch(n, (now, before) => console.log(now, before))`,
    view: '<button @click="n++" />',
    has: ['box lastN = n', 'effect before-update [n] {', 'if (Object.is(n, lastN.current)) return;'],
  },
  'an immediate watcher runs at the start': {
    code: `import { ref, watch } from 'vue'\nconst n = ref(0)\nwatch(n, (now) => console.log(now), { immediate: true })`,
    view: '<button @click="n++" />',
    has: ['effect before-update [n] {', 'const now = n;'],
    not: ['Object.is'],
  },
  'a watcher after the page changed, with a cleanup': {
    code: `import { ref, watch } from 'vue'\nconst n = ref(0)\nwatch(n, (now, _, onCleanup) => { const t = setTimeout(() => {}, now); onCleanup(() => clearTimeout(t)) }, { flush: 'post', immediate: true })`,
    view: '<button @click="n++" />',
    has: ['effect before-paint [n] {', 'return () => clearTimeout(t);'],
  },
  'a watcher made in onMounted runs before the page shows a change, unless it says otherwise': {
    code: `import { onMounted, ref, watch } from 'vue'\nconst n = ref(0)\nonMounted(() => { watch(n, (now) => console.log(now), { immediate: true }); watch(n, (now) => console.info(now), { immediate: true, flush: 'post' }) })`,
    view: '<button @click="n++" />',
    has: ['effect before-update [n] {\n    const now = n;\n    console.log(now);', 'effect before-paint [n] {\n    const now = n;\n    console.info(now);'],
  },
  'a list that a watcher makes is compared part by part': {
    code: `import { ref, watch } from 'vue'\nconst a = ref(0)\nconst b = ref(0)\nwatch(() => [a.value, b.value], ([x, y]) => console.log(x, y))`,
    view: '<button @click="a++; b++" />',
    has: ['effect before-update [a, b] {', 'if (Object.is(a, lastSeen.current[0]) && Object.is(b, lastSeen.current[1])) return;'],
  },
  'an object that a watcher makes is made once for each change of what it reads': {
    code: `import { ref, watch } from 'vue'\nconst a = ref(0)\nwatch(() => ({ a: a.value }), (now) => console.log(now.a))`,
    view: '<button @click="a++" />',
    has: ['derived memo watched = {', 'effect before-update [watched] {'],
  },
  'a member written with the value it has: Vue is silent, the form may not be': {
    code: `import { ref, watch } from 'vue'\nconst user = ref({ name: 'a' })\nwatch(user, () => console.log('changed'), { deep: true })`,
    view: `<button @click="user.name = 'a'" />`,
    has: ['effect before-update [user] {'],
    trusted: ['vue-watch-same'],
  },
  'what the parent gives may be changed by it from inside': {
    code: `import { watch } from 'vue'\nconst props = defineProps<{ user: { name: string }; n: number }>()\nwatch(() => props.user, () => console.log('user'))\nwatch(() => props.n, () => console.log('n'))`,
    has: ['effect before-update [user] {', 'effect before-update [n] {'],
    trusted: ['vue-watch-given'],
  },
  'watchEffect runs at once and follows what it reads': {
    code: `import { ref, watchEffect } from 'vue'\nconst n = ref(0)\nwatchEffect(() => { document.title = String(n.value) })`,
    view: '<button @click="n++" />',
    has: ['effect before-update tracked {', 'document.title = String(n);'],
  },
  'mounted and unmounted are an effect and its cleanup': {
    code: `import { onMounted, onUnmounted } from 'vue'\nconst on = () => {}\nonMounted(() => window.addEventListener('resize', on))\nonUnmounted(() => window.removeEventListener('resize', on))`,
    has: ['effect before-paint mount {', "window.addEventListener('resize', on);", 'return () => {', "window.removeEventListener('resize', on);"],
  },
  // names
  'a prop with a name JavaScript keeps for itself': { code: 'defineProps<{ static?: boolean }>()', view: '<p :hidden="static" />', has: ['prop static?: boolean = false', '<p hidden={staticProp} />'] },
  'a slot with the name of a prop': { code: 'defineProps<{ title?: string }>()', view: '<p><slot name="title">{{ title }}</slot></p>', has: ['prop title?: string', 'prop titleSlot? (markup)', '<$slot name="titleSlot">'] },
  'functions of Vue under other names, and as members of it': {
    code: `import { ref as state } from 'vue'\nimport * as Vue from 'vue'\nconst n = state(1)\nconst two = Vue.computed(() => n.value * 2)`,
    view: '<p>{{ two }}</p>',
    has: ['cell n = 1', 'derived memo two = n * 2'],
  },
  'functions of Vue that a tool imports by itself': { code: 'const n = ref(1)\nconst two = computed(() => n.value * 2)', view: '<p>{{ two }}</p>', has: ['cell n = 1', 'derived memo two = n * 2'], trusted: ['vue-auto-import'] },
  'a function of the project that has the name of one of Vue': { code: `const ref = (n: number) => n + 1\nconst n = ref(1)`, view: '<p>{{ n }}</p>', has: ['function ref = ', '= ref(1)'] },
  // text
  'text as Vue shows it': {
    code: `defineProps<{ on: boolean; n: number; s?: string; user: { name: string } }>()`,
    view: '<p>{{ on }}</p><p>{{ n }}</p><p>{{ s }}</p><p>{{ user }}</p><p>{{ user.name }}</p>',
    has: ['{$text(on)}', '{n}', '{s}', '{$text(user)}', '{user.name}'],
  },
  'space is condensed: one between words, none where lines break between tags': {
    code: '',
    view: '\n  <p>  a\n     b  </p>\n  <i>x</i> <b>y</b>\n  <u>z</u>\n',
    has: ['{" a b "}', '{" "}'],
  },
  'space in <pre> stays': { code: '', view: '<pre>a\n  b</pre>', has: ['{"a\\n  b"}'] },
  // attributes
  'attributes by their HTML names, whether true and false are left as they are': {
    code: 'defineProps<{ on: boolean; n: number }>()',
    view: '<label for="a" :tabindex="n" :aria-hidden="on" :hidden="on" class="x" :data-on="on" />',
    has: ['for="a"', 'tabindex={n}', 'aria-hidden={on}', 'hidden={on}', 'class="x"', 'data-on={on}'],
  },
  'class and style in their forms': {
    code: 'defineProps<{ on: boolean; w: number }>()',
    view: `<p class="a" :class="['b', { c: on }]" style="color: red" :style="{ width: w + 'px' }" />`,
    has: ['class={$class("a", "b", on && "c")}', 'color: "red",', "width: w + 'px'"],
  },
  'v-show hides by the style, v-if takes away': {
    code: 'defineProps<{ on: boolean }>()',
    view: '<p v-show="on">a</p><p v-if="on">b</p><p v-else>c</p>',
    has: ['<$case test={on}>', '<$else>'],
  },
  'v-html and v-text': { code: 'defineProps<{ html: string }>()', view: '<p v-html="html" /><p v-text="html" />', has: ['<$html value={html} />', '{html}'] },
  // events of the template
  'modifiers of an event': {
    code: 'const go = () => {}',
    view: '<a @click.stop.prevent="go" @keydown.enter="go" @scroll.passive="go" @focus.capture="go" />',
    has: ['on:click={$event(go, { first: ["stop","prevent"] })}', 'if (event.key !== "Enter") return;', 'on:scroll={$event(go, { passive: true })}', 'on:focus={$event(go, { capture: true })}'],
  },
  // lists
  'v-for over a list, an object and a number': {
    code: 'defineProps<{ rows: { id: number }[]; map: Record<string, string> }>()',
    view: '<i v-for="(r, i) in rows" :key="r.id">{{ i }}</i><b v-for="(v, k, i) in map" :key="k">{{ v }}{{ k }}{{ i }}</b><u v-for="n in 3" :key="n">{{ n }}</u>',
    has: ['<$each list={rows} item={(r, i) => {}} key={r.id}>', '<$each list={Object.entries(map)} item={([k, v], i) => {}} key={k}>'],
  },
  'v-for before v-if on one tag: v-if comes first': { code: 'defineProps<{ rows: number[]; on: boolean }>()', view: '<i v-if="on" v-for="r in rows" :key="r">{{ r }}</i>', has: ['<$case test={on}>'] },
  // slots
  'slots by name, with values and with something to show when nothing is given': {
    code: 'defineProps<{ rows: string[] }>()',
    view: '<ul><li v-for="(r, i) in rows" :key="r"><slot name="row" :row="r" :at="i">{{ r }}</slot></li></ul><slot />',
    has: ['prop row? (markup of scope)', 'prop children? (markup)', 'row: r,', 'at: i'],
  },
  'what a parent gives to slots': {
    code: `import Child from './Child.vue'`,
    view: '<Child><template #head>h</template>body<template #row="{ row }">{{ row }}</template></Child>',
    files: { 'Child.vue': '<template><p><slot name="head" /><slot /><slot name="row" row="x" /></p></template>' },
    has: ['<$give name="head">', '<$give name="row" args={["scope"]}>', '{$text(scope.row)}', '{"body"}'],
  },
  // components
  'a model on a component is a prop and an event': {
    code: `import { ref } from 'vue'\nimport Field from './Field.vue'\nconst text = ref('')\nconst open = ref(false)`,
    view: '<Field v-model="text" v-model:open="open" />',
    files: { 'Field.vue': `<script setup lang="ts">const text = defineModel<string>()\nconst open = defineModel<boolean>('open')</script><template><p>{{ text }}{{ open }}</p></template>` },
    has: ['modelValue={text}', 'open={open}', 'on:onModelValueChange={value => $write(text, value)}', 'on:onOpenChange={value => $write(open, value)}'],
  },
  'provide and inject by a key are a context': {
    code: `import { provide, ref } from 'vue'\nimport { key } from './key'\nconst n = ref(1)\nprovide(key, n)`,
    files: { 'key.ts': `import type { InjectionKey, Ref } from 'vue'\nexport const key: InjectionKey<Ref<number>> = Symbol('n')` },
    has: ['provide key = n'],
  },
  'Teleport, with a place and without moving': { code: '', view: '<Teleport to="body"><p>a</p></Teleport>', has: ['<$portal'] },
  'a component chosen by a value': { code: 'defineProps<{ as: string }>()', view: '<component :is="as" class="x">a</component>', has: ['is={as} className="x">'] },
  // the component itself
  'attributes the parent gives and nobody declared go to the root': { code: '', view: '<p>a</p>', has: ['undeclared attributes go to the root'] },
  'inheritAttrs: false keeps them off, and $attrs says where they go': {
    code: 'defineOptions({ inheritAttrs: false })',
    view: '<div><input v-bind="$attrs"></div>',
    has: ['rest attrs, attributes of input', '<input {...attrs} />'],
    not: ['undeclared attributes'],
  },
  '$attrs beside a class of the element: both classes stay': {
    code: 'defineOptions({ inheritAttrs: false })',
    view: '<div><input class="a" v-bind="$attrs"></div>',
    has: ['class="a"', '{...$merge(attrs)}'],
  },
  'what a composable makes for its callers has names of its own': {
    code: `import { useSteps } from './steps'\nconst { step } = useSteps()`,
    view: '<button @click="step = 1">{{ step }}</button>',
    files: { 'steps.ts': `import { ref } from 'vue'\nexport function useSteps() { const step = ref(0); const next = () => { step.value++ }; return { step, next } }` },
    has: ['on:click={() => setStep(1)}'],
  },
  'what a parent reaches through a ref': { code: `const focus = () => {}\ndefineExpose({ focus })`, has: ['expose {', 'focus'] },
  // the options API
  'a component written with options': {
    code: `<script>
export default {
  name: 'Counter',
  props: { step: { type: Number, default: 1 } },
  emits: ['change'],
  data() { return { n: 0 } },
  computed: { double() { return this.n * 2 } },
  watch: { n(now) { this.$emit('change', now) } },
  mounted() { this.add() },
  methods: { add() { this.n += this.step } },
}
</script>
<template><button @click="add">{{ double }}</button></template>`,
    has: ['component Counter (exported, only as the default)', 'prop step?: number = 1', 'cell n = 0', 'derived memo double = n * 2', '$write(n, $latest(n) + step);', 'effect before-paint mount {', 'onChange?.(now);', '<button on:click={add}>'],
  },
  // two scripts
  'a second script beside <script setup>': {
    code: `<script lang="ts">export const SIZES = ['s', 'm'] as const\nexport interface Row { id: number }</script>
<script setup lang="ts">defineProps<{ row: Row }>()</script>
<template><i v-for="s in SIZES" :key="s">{{ s }}{{ row.id }}</i></template>`,
    has: ["export const SIZES = ['s', 'm'] as const;", 'prop row: Row', 'list={SIZES}'],
  },
  // composables
  'a composable that gives refs, and one of them written by its caller': {
    code: `import { useMenu } from './menu'\nconst { open } = useMenu()`,
    view: '<button @click="open = false">{{ open }}</button>',
    files: { 'menu.ts': `import { ref } from 'vue'\nexport function useMenu() { const open = ref(false); const n = ref(0); return { open, n } }` },
    has: ['= useMenu()', 'on:click={() => setOpen(false)}'],
  },
  'a composable written in the setup that uses nothing of it': {
    code: `import { ref } from 'vue'\nfunction useFlag() { const on = ref(false); return { on, flip: () => { on.value = !on.value } } }\nconst flag = useFlag()`,
    view: '<button @click="flag.flip">{{ flag.on.value }}</button>',
    has: ['hook useFlag()', '= useFlag()'],
  },
  'a function that sets up state is a hook whatever it is called': {
    code: "import { counterOf } from './counter'\nconst { n } = counterOf(2)",
    view: '<p>{{ n }}</p>',
    files: { 'counter.ts': "import { ref } from 'vue'\nexport const counterOf = (start: number) => { const n = ref(start); return { n } }" },
    has: ['names n:hook', '} = counterOf(2)'],
  },
  'a composable that ends in several ways has one result': {
    code: "import { inject, ref } from 'vue'\nfunction useField() { const own = ref(''); const field = inject<{ name: string } | null>('field', null); if (!field) return null; return { own, name: field.name } }\nconst field = useField()",
    view: '<p>{{ field?.name }}</p>',
    has: ['hook useField()', 'returns $initial(!field) ? null : {', '{field?.name}'],
  },
  'an id that is only made when none is given is made first': {
    code: "import { useId } from 'vue'\nconst props = defineProps<{ id?: string }>()\nconst inputId = props.id ?? useId()",
    view: '<input :id="inputId">',
    has: ['id ownId', 'cell inputId lazy = id ?? ownId'],
  },
  'an import from the top of a project is of the source folder the file is in': {
    code: "import { size } from '@/size'",
    view: '<p>{{ size }}</p>',
    files: { 'size.ts': "export const size = 'top'", 'other/src/size.ts': 'export const size = { a: 1 }' },
    has: ['{size}'],
  },
  'what push gives back is the new length': {
    code: "import { ref } from 'vue'\nconst list = ref([1])\nconst add = () => { const many = list.value.push(2); console.log(many) }",
    view: '<button @click="add">{{ list.length }}</button>',
    has: ['const many = ($write(list, [...$latest(list), 2]), $latest(list).length);'],
  },
  // contexts
  'a context without a type holds what its provider gives': {
    code: "import { inject } from 'vue'\nconst menu = inject('menu')",
    view: '<p>{{ menu?.open.value }}</p>',
    files: { 'Menu.vue': "<script setup>\nimport { provide, ref } from 'vue'\nconst open = ref(true)\nprovide('menu', { open })\n</script>\n<template><slot /></template>" },
    has: ['import { MenuContext } from "./Menu.vue"', 'context menu = MenuContext', '{$text(menu?.open)}'],
  },
  'a reactive object that is provided stays live': {
    code: "import { provide, reactive } from 'vue'\nconst state = reactive({ n: 0 })\nprovide('state', state)",
    view: '<button @click="state.n++"><slot /></button>',
    has: ['provide StateContext = state'],
    not: ['$initial'],
  },
  'the pair of functions reka-ui makes for a context': {
    code: "import { useSide } from './side'\nconst { open } = useSide()",
    view: '<p>{{ open }}</p>',
    files: { 'side.ts': "import { createContext } from 'reka-ui'\nimport type { Ref } from 'vue'\nexport const [useSide, provideSide] = createContext<{ open: Ref<boolean> }>('Side')" },
    has: ['names open:hook', '} = useSide()'],
  },
  // refs that go from one piece of code to another
  'a ref that a child writes is provided with what sets it': {
    code: "import { provide, ref } from 'vue'\nimport Item from './Item.vue'\nconst open = ref(true)\nprovide('menu', { open })",
    view: '<Item v-if="open" />',
    files: { 'Item.vue': "<script setup>\nimport { inject } from 'vue'\nconst { open } = inject('menu')\n</script>\n<template><li @click=\"open = false\" /></template>" },
    has: ['function setOpen = (next: boolean) => {', 'provide MenuContext = {\n    open,\n    setOpen\n  }'],
  },
  'a ref that nobody writes is provided alone': {
    code: "import { provide, ref } from 'vue'\nimport Item from './Item.vue'\nconst open = ref(true)\nprovide('menu', { open })",
    view: '<Item v-if="open" />',
    files: { 'Item.vue': "<script setup>\nimport { inject } from 'vue'\nconst { open } = inject('menu')\n</script>\n<template><li :hidden=\"open\" /></template>" },
    has: ['provide MenuContext = {\n    open\n  }'],
    not: ['setOpen'],
  },
  'a composable that writes the ref it is given is given what sets it': {
    code: "import { ref } from 'vue'\nimport { useClose } from './close'\nconst open = ref(true)\nconst close = useClose(open)",
    view: '<p v-if="open" @click="close" />',
    files: { 'close.ts': "import type { Ref } from 'vue'\nimport { onMounted } from 'vue'\nexport function useClose(open: Ref<boolean>) { onMounted(() => {}); return () => { open.value = false } }" },
    has: ['hook close = useClose(open, setOpen)'],
  },
  'the same without types, as the call shows it': {
    code: "import { computed, ref } from 'vue'\nfunction useHalf(size) { const half = computed(() => size.value / 2); return { half, clear: () => { size.value = 0 } } }\nconst size = ref(4)\nconst { half, clear } = useHalf(size)",
    view: '<p @click="clear">{{ half }}</p>',
    has: ['hook useHalf(size, setSize: (next: any) => void)', 'derived memo half = size / 2', 'setSize(0);', '} = useHalf(size, setSize)'],
  },
  'a ref made of what may be a function follows it': {
    code: "import { ref, toRef, type MaybeRefOrGetter } from 'vue'\nfunction useOff(o: { off?: MaybeRefOrGetter<boolean> }) { const off = toRef(o.off); const n = ref(0); return { off, n } }\nconst wide = ref(false)\nconst { off } = useOff({ off: () => wide.value })",
    view: '<p @click="wide = !wide">{{ off }}</p>',
    has: ['off: o.off', 'off: wide'],
    not: ['cell off ='],
  },
  'calls that give a ref, a function and a value for one that may be any': {
    code: "import { computed, ref, toValue, type MaybeRefOrGetter } from 'vue'\nfunction useTwice(n: MaybeRefOrGetter<number>) { const twice = computed(() => toValue(n) * 2); return { twice } }\nconst n = ref(1)\nconst a = useTwice(n)\nconst b = useTwice(() => n.value + 1)\nconst c = useTwice(3)",
    view: '<p @click="n++">{{ a.twice }}{{ b.twice }}{{ c.twice }}</p>',
    has: ['derived memo twice = n * 2', 'useTwice(n)', 'useTwice(n + 1)', 'useTwice(3)'],
  },
  'a default beside a ref that always holds a number stands only where no ref is given': {
    code: "import { ref, toRef, type MaybeRefOrGetter } from 'vue'\nfunction useSize(o: { size?: MaybeRefOrGetter<number> }) { const { size = 1 } = o; return { size: toRef(size) } }\nconst wide = ref(3)\nconst { size } = useSize({ size: () => wide.value })",
    view: '<p @click="wide++">{{ size }}</p>',
    has: ['derived size = o.size === undefined ? 1 : o.size', 'size: wide'],
    not: ['cell size ='],
  },
  'null where nobody provides goes with the context when all that ask agree': {
    code: "import { inject, provide } from 'vue'\nimport { groupKey } from './key'\nimport Item from './Item.vue'\nconst outer = inject(groupKey, null)\nprovide(groupKey, { size: 2 })",
    view: '<Item v-if="outer === null" />',
    files: {
      'key.ts': "import type { InjectionKey } from 'vue'\nexport const groupKey: InjectionKey<{ size: number }> = Symbol('group')",
      'Item.vue': '<script setup lang="ts">\nimport { inject } from \'vue\'\nimport { groupKey } from \'./key\'\nconst group = inject(groupKey, null)\n</script>\n<template><li>{{ group?.size }}</li></template>',
    },
    has: ['context outer = groupKey'],
    not: ['=== undefined'],
  },
  'null where nobody provides, for one of those that ask': {
    code: "import { inject } from 'vue'\nimport { groupKey } from './key'\nimport Item from './Item.vue'\nconst outer = inject(groupKey, null)",
    view: '<Item v-if="outer === null" />',
    files: {
      'key.ts': "import type { InjectionKey, Ref } from 'vue'\nexport const groupKey: InjectionKey<{ size: Ref<number> }> = Symbol('group')",
      'Item.vue': '<script setup lang="ts">\nimport { inject } from \'vue\'\nimport { groupKey } from \'./key\'\nconst group = inject(groupKey)\n</script>\n<template><li>{{ group?.size.value }}</li></template>',
    },
    has: ['context givenOuter = groupKey', 'derived memo outer = givenOuter === undefined ? null : givenOuter'],
    not: ['context groupKey = null'],
  },
  'a ref made on the spot for a composable has a name first': {
    code: "import { computed, ref, type Ref } from 'vue'\nfunction useHalf(size: Ref<number>) { const half = computed(() => size.value / 2); return { half, clear: () => { size.value = 0 } } }\nconst { half, clear } = useHalf(ref(3))",
    view: '<p @click="clear">{{ half }}</p>',
    has: ['cell held = 3', 'useHalf(held, setHeld)'],
  },
  'a composable that gives one ref, which the caller writes, gives a pair': {
    code: "import { ref } from 'vue'\nfunction useFlag() { const flag = ref(false); return flag }\nconst flag = useFlag()",
    view: '<p @click="flag = !flag">{{ flag }}</p>',
    has: ['returns [flag, setFlag]', 'hook [flag, setFlag] = useFlag()', 'on:click={() => setFlag(!flag)}'],
  },
  'a type of refs is one of what they hold': {
    code: "import type { ComputedRef, HTMLAttributes, Ref } from 'vue'\ninterface Menu { open: Ref<boolean>; many: ComputedRef<number>; panel: Ref<HTMLElement | null>; look?: HTMLAttributes['class'] }\ndefineProps<{ onOpen?: (menu: Menu) => void }>()",
    view: '<p />',
    has: ['open: boolean;', 'many: number;', 'panel: {\n    current: HTMLElement | null;\n  };', 'look?: HTMLAttributes<HTMLElement>["className"];', 'import type { HTMLAttributes } from "react"'],
    not: ['from "vue"'],
  },
  'lists of attributes and what can be shown have the types React has for them': {
    code: "import type { ButtonHTMLAttributes as Attrs, CSSProperties, FunctionalComponent, TextareaHTMLAttributes, VNodeChild } from 'vue'\ninterface Props extends /* @vue-ignore */ Attrs { look?: CSSProperties; field?: TextareaHTMLAttributes; mark?: FunctionalComponent; title?: FunctionalComponent | string | number | null; end?: VNodeChild }\ndefineProps<Props>()",
    view: '<p />',
    has: ['extends ButtonHTMLAttributes<HTMLButtonElement> {', 'field?: TextareaHTMLAttributes<HTMLTextAreaElement>;', 'mark?: ElementType;', 'title?: ReactNode;', 'end?: ReactNode;', 'look?: CSSProperties;', 'import type { ReactNode } from "react"'],
    not: ['from "vue"'],
  },
  'props that Vue is told to ignore stay attributes': {
    code: "import type { ButtonHTMLAttributes, InputHTMLAttributes } from 'vue'\ninterface Props extends /* @vue-ignore */ ButtonHTMLAttributes { size?: string }\ndefineProps<Props & /* @vue-ignore */ InputHTMLAttributes>()",
    view: '<p :title="$attrs.disabled" />',
    has: ['prop size?', 'names size:prop attrs:rest'],
    not: ['prop disabled'],
  },
  'a type of Vue keeps its name where the file has another meaning for the one of React': {
    code: "import type { VNodeChild } from 'vue'\ntype ReactNode = 'line' | 'box'\ndefineProps<{ kind: ReactNode; end?: VNodeChild }>()",
    view: '<p />',
    has: ['kind: ReactNode;', 'end?: VNodeChild;', 'import type { VNodeChild } from "vue"'],
    not: ['from "react"'],
  },
  // elements that several look at
  'an element another component only uses is in a box for both': {
    code: "import { provide, ref } from 'vue'\nimport Item from './Item.vue'\nconst field = ref<HTMLInputElement | null>(null)\nprovide('form', { field })",
    view: '<div><input ref="field"><Item /></div>',
    files: { 'Item.vue': "<script setup>\nimport { inject } from 'vue'\nconst form = inject('form')\n</script>\n<template><li @click=\"form.field.value.focus()\" /></template>" },
    has: ['element field', 'ref={field}'],
  },
  'an element another component follows is state': {
    code: "import { provide, ref } from 'vue'\nimport Item from './Item.vue'\nconst field = ref<HTMLInputElement | null>(null)\nprovide('form', { field })",
    view: '<div><input ref="field"><Item /></div>',
    files: { 'Item.vue': "<script setup>\nimport { computed, inject } from 'vue'\nconst form = inject('form')\nconst id = computed(() => form.field.value?.id)\n</script>\n<template><li>{{ id }}</li></template>" },
    has: ['cell field: HTMLInputElement | null = null', 'ref={node => $write(field, node)}'],
  },
  'the same when it goes there under another name': {
    code: "import { provide, ref } from 'vue'\nimport Item from './Item.vue'\nconst field = ref<HTMLInputElement | null>(null)\nconst form = { field }\nprovide('form', form)",
    view: '<div><input ref="field"><Item /></div>',
    files: { 'Item.vue': "<script setup>\nimport { inject, watch } from 'vue'\nconst form = inject('form')\nconst { field: input } = form\nwatch(input, () => {})\n</script>\n<template><li /></template>" },
    has: ['cell field: HTMLInputElement | null = null'],
  },
  'where one call gives an element as state, all do': {
    code: "import { ref } from 'vue'\nimport { useFocus } from './focus'\nconst el = ref<HTMLElement | null>(null)\nuseFocus(el)",
    view: '<p ref="el" />',
    files: {
      'focus.ts': "import { onMounted, type Ref } from 'vue'\nexport function useFocus(el: Ref<HTMLElement | null>) { onMounted(() => el.value?.focus()) }",
      'Other.vue': "<script setup lang=\"ts\">\nimport { ref } from 'vue'\nimport { useFocus } from './focus'\nconst el = ref<HTMLElement | null>(null)\nuseFocus(el)\n</script>\n<template><p ref=\"el\">{{ el?.id }}</p></template>",
    },
    has: ['cell el: HTMLElement | null = null', 'hook useFocus(el)'],
  },
  // names
  'a name inside a function that the component has too': {
    code: "import { useAttrs } from 'vue'\nconst labelOf = (attrs: Record<string, unknown>) => String(attrs.title)\nconst attrs = useAttrs()",
    view: '<p>{{ labelOf(attrs) }}</p>',
    has: ['function labelOf = (attrs2: Record<string, unknown>) => String(attrs2.title)', 'labelOf(attrs)'],
  },
};

for (const [what, c] of Object.entries(CASES)) {
  test(what, () => {
    const code = fileOf(c);
    const unit = readVue({ file: 'Main.vue', code, files: new Map(Object.entries({ ...c.files, 'Main.vue': code })) });
    const text = unitText(unit);
    assert.deepEqual(unit.unread, [], text);
    assert.deepEqual(checkForm(unit), []);
    for (const line of c.has ?? []) assert.ok(text.includes(line), `no ${line} in\n${text}`);
    for (const line of c.not ?? []) assert.ok(!text.includes(line), `${line} in\n${text}`);
    if (c.trusted) assert.deepEqual(unit.trusted?.map((x) => x.code), c.trusted);
  });
}
