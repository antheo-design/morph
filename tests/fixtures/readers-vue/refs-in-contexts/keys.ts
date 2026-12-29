import type { ComputedRef, InjectionKey, Ref } from 'vue'

export interface Listbox {
  open: Ref<boolean>
  active: Ref<string | null>
  many: ComputedRef<boolean>
  label: string
}

export const listboxKey: InjectionKey<Listbox> = Symbol('listbox')
