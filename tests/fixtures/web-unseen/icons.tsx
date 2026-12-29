import { ArrowRight, Check, Command, type LucideProps, type LucideIcon } from 'lucide-react';
export type Icon = LucideIcon;
export const Icons = {
  logo: Command,
  check: Check,
  arrowRight: ArrowRight,
  gitHub: ({ ...props }: LucideProps) => (
    <svg aria-hidden="true" focusable="false" data-prefix="fab" role="img" viewBox="0 0 496 512" {...props}>
      <path fill="currentColor" d="M165.9 397.4c0 2-2.3 3.6-5.2 3.6" />
    </svg>
  ),
  spinner: (props: { className?: string }) => <svg viewBox="0 0 10 10" {...props}><circle cx="5" cy="5" r="4" /></svg>,
};
