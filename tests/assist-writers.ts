import assert from 'node:assert/strict';
import { join } from 'node:path';
import { compile, type AssistWriter, type WebTarget } from '../src/index.js';
import { FIXTURES } from './helpers.js';

export const STAMP = join(FIXTURES, 'AssistStamp.tsx');
const NO_LONGER_REFUSED = 'this fixture is no longer refused: the assisted-mode tests need a refused source';

/** The precondition of every assisted-mode test on AssistStamp: the compiler still refuses it (its class component). */
export async function assertStampRefused(targets: WebTarget[] = ['vue', 'svelte', 'angular'], file = STAMP): Promise<void> {
  const r = await compile(file, { targets, typecheck: false });
  for (const t of r.targets) {
    assert.ok(t.status === 'unsupported' && t.diagnostics.some((d) => d.severity === 'error' && d.code === 'class-component'), `${t.target}: ${NO_LONGER_REFUSED} (status ${t.status})`);
  }
}

/**
 * Stand-in writers for assisted mode's gate tests: each returns a reply as a model would (one fenced block), written by
 * hand for tests/fixtures/components/AssistStamp.tsx. No test calls a provider.
 */
const fence = (code: string): string => `Here is the file.\n\n\`\`\`vue\n${code}\`\`\`\n`;

const CARD = 'flex w-56 flex-col gap-2 rounded-xl bg-white p-4 shadow';
const BUTTON = 'rounded bg-zinc-900 px-3 py-1 text-sm text-white';

/** Vue: a correct hand-written conversion (Stamp's cloneElement adds its class to the one child it is given). */
export const VUE_CORRECT = `<script setup lang="ts">
import { ref } from 'vue';
const n = ref(0);
</script>

<template>
  <div class="${CARD}">
    <button type="button" class="${BUTTON}" @click="n = n + 1">Add</button>
    <span class="text-emerald-700">Count {{ n }}</span>
  </div>
</template>
`;

/** Vue: compiles and type-checks, but the card is dark: it renders differently. */
export const VUE_WRONG_PIXELS = VUE_CORRECT.replace('bg-white p-4', 'bg-zinc-800 p-4');

/** Vue: compiles, type-checks and looks right but for one digit (it counts from 1): a few pixels, under 1% of the page. */
export const VUE_WRONG_DIGIT = VUE_CORRECT.replace('const n = ref(0);', 'const n = ref(1);');

/** Vue: renders exactly, but starts an interval it never clears. */
export const VUE_LEAKS = VUE_CORRECT.replace("import { ref } from 'vue';\nconst n = ref(0);", "import { onMounted, ref } from 'vue';\nconst n = ref(0);\nonMounted(() => {\n  window.setInterval(() => undefined, 1000);\n});");

/** Vue: compiles, but fails the strict type check (a string where the ref holds numbers). */
export const VUE_TYPE_ERROR = VUE_CORRECT.replace('const n = ref(0);', "const n = ref<number>('0');");

/** Vue: the compiler rejects it (an end tag that was never opened). */
export const VUE_BROKEN = VUE_CORRECT.replace('<span class="text-emerald-700">Count {{ n }}</span>', '<span class="text-emerald-700">Count {{ n }}</p>');

/** Vue: correct, but it still holds a mark of code the compiler did not convert. */
export const VUE_MARKED = VUE_CORRECT.replace('  </div>\n</template>', '    <!-- antheo-morph: not converted: cloneElement -->\n  </div>\n</template>');

/** Svelte 5: the same correct conversion. */
export const SVELTE_CORRECT = `<script lang="ts">
let n = $state(0);
</script>

<div class="${CARD}"><button type="button" class="${BUTTON}" onclick={() => (n = n + 1)}>Add</button><span class="text-emerald-700">Count {n}</span></div>
`;

/** Angular: the same correct conversion (standalone, OnPush, a signal). */
export const ANGULAR_CORRECT = `import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
@Component({
  selector: 'ui-assist-stamp',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    style: 'display: contents',
  },
  template: \`<div class="${CARD}">
    <button type="button" class="${BUTTON}" (click)="n.set(n() + 1)">Add</button>
    <span class="text-emerald-700">Count {{ n() }}</span>
  </div>\`,
})
export class AssistStamp {
  protected readonly n = signal(0);
}
export default AssistStamp;
`;

/** Angular: fails the strict template check (a method the class does not have). */
export const ANGULAR_TYPE_ERROR = ANGULAR_CORRECT.replace('(click)="n.set(n() + 1)"', '(click)="add()"');

/** A writer that answers each attempt with the next reply (the last one again after the end), recording the requests. */
export function scripted(codes: string[], wrap: (code: string) => string = fence): { writer: AssistWriter; calls: Parameters<AssistWriter>[0][] } {
  const calls: Parameters<AssistWriter>[0][] = [];
  const writer: AssistWriter = async (request) => {
    calls.push(request);
    return wrap(codes[calls.length - 1] ?? codes[codes.length - 1] ?? '');
  };
  return { writer, calls };
}
