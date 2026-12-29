<script setup lang="ts">
defineProps({ checked: Boolean, disabled: Boolean, readOnly: Boolean, either: [String, Boolean] })
</script>

<template><button :aria-checked="checked" :disabled="disabled">{{ typeof checked }} {{ checked }} {{ typeof readOnly }} {{ typeof either }}</button></template>
