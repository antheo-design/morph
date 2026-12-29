import { inject } from 'vue'
import { listboxKey, type Listbox } from './keys'

export function useListbox(): Listbox {
  const listbox = inject(listboxKey)
  if (!listbox) throw new Error('An option has to be inside a list box.')
  return listbox
}
