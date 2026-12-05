import { forwardRef, type ReactNode } from 'react';
import { motion, type HTMLMotionProps } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface MotionButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  children?: ReactNode;
  tone?: 'brand' | 'dark';
  withArrow?: boolean;
}

const tones = {
  brand: 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/25 hover:bg-indigo-500',
  dark: 'bg-zinc-900 text-white shadow-lg shadow-zinc-900/20 hover:bg-zinc-800',
};

export const MotionButton = forwardRef<HTMLButtonElement, MotionButtonProps>(({ tone = 'brand', withArrow = true, className, children, ...props }, ref) => (
  <motion.button
    ref={ref}
    type="button"
    whileHover={{ scale: 1.04 }}
    whileTap={{ scale: 0.96 }}
    transition={{ type: 'spring', stiffness: 400, damping: 17 }}
    className={cn('group inline-flex h-11 items-center gap-2 rounded-full px-6 text-sm font-semibold transition-colors', tones[tone], className)}
    {...props}
  >
    {children}
    {withArrow && <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />}
  </motion.button>
));
MotionButton.displayName = 'MotionButton';
