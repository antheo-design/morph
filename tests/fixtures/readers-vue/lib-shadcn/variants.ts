export type BadgeVariants = 'default' | 'outline'
const looks: Record<BadgeVariants, string> = { default: 'bg-black text-white', outline: 'border' }
export const badgeVariants = (variant: BadgeVariants = 'default') => `badge ${looks[variant]}`
