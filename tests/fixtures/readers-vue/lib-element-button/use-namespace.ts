export const useNamespace = (base = 'el') => (block: string, modifier = '') => modifier ? `${base}-${block}--${modifier}` : `${base}-${block}`
