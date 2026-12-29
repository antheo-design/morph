import { createContext } from 'reka-ui'
import type { ComputedRef, Ref } from 'vue'

export interface Sidebar {
  open: Ref<boolean>
  state: ComputedRef<'expanded' | 'collapsed'>
  side: string
  toggle: () => void
}

export const [useSidebar, provideSidebar] = createContext<Sidebar>('Sidebar')
