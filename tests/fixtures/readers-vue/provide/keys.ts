import type { InjectionKey, Ref } from 'vue'
export interface Group { value: Ref<string>; select: (v: string) => void; name: string }
export const groupKey: InjectionKey<Group> = Symbol('group')
