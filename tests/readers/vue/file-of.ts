/** A file around a piece of `<script setup lang="ts">` and of a template; a whole file when `code` starts with `<`. */
export function fileOf(c: { code: string; view?: string }): string {
  return c.code.startsWith('<') ? c.code : `<script setup lang="ts">\n${c.code}\n</script>\n<template>${c.view ?? '<p />'}</template>`;
}
