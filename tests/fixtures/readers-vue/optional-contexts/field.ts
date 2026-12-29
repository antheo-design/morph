import { inject, provide, ref, type InjectionKey, type Ref } from 'vue'

export interface Group {
  disabled: Ref<boolean>
  picked: Ref<string | null>
  pick?: (value: string) => void
}
export const groupKey: InjectionKey<Group> = Symbol('group')

export function provideGroup(pickable: boolean) {
  const disabled = ref(false)
  const picked = ref<string | null>(null)
  provide(groupKey, { disabled, picked, ...(pickable ? { pick: (value: string) => { picked.value = value } } : {}) })
  return { disabled, picked }
}

/** Nothing at all where no group is around, and state of its own beside the group's where one is. */
export function useMembership() {
  const presses = ref(0)
  const group = inject(groupKey, null)
  if (!group) return null
  return { presses, group, press: () => { presses.value++ } }
}
