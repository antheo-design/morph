import { inject, type ComputedRef, type InjectionKey, type Ref } from 'vue'

export interface DisclosureState {
  open: Ref<boolean>
  buttonId: string
  panelId: string
  label: ComputedRef<string>
  toggle(): void
  close(): void
}
export const DisclosureContext: InjectionKey<DisclosureState> = Symbol('DisclosureContext')

export function useDisclosureContext(component: string) {
  const context = inject(DisclosureContext, null)
  if (context === null) throw new Error(`<${component} /> is missing a parent <Disclosure /> component.`)
  return context
}
