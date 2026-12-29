import type { ExtractPropTypes, PropType } from 'vue'

export const buttonProps = {
  tag: { type: String, default: 'button' },
  type: { type: String as PropType<'primary' | 'success' | ''>, default: '' },
  nativeType: { type: String as PropType<'button' | 'submit'>, default: 'button' },
  color: String,
  icon: { type: String, default: '' },
  loading: Boolean,
  disabled: Boolean,
  round: Boolean,
  circle: Boolean,
} as const
export const buttonEmits = {
  click: (evt: MouseEvent) => evt instanceof MouseEvent,
}
export type ButtonProps = ExtractPropTypes<typeof buttonProps>
