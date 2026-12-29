import * as React from 'react';

import { cva, type VariantProps } from 'class-variance-authority';
const buttonVariants = cva('btn', { variants: { variant: { default: 'solid', outline: 'line' } }, defaultVariants: { variant: 'default' } });
export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants> & { asChild?: boolean };
const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, asChild = false, ...props }, ref) => {

  return <button className={buttonVariants({ variant, className })} ref={ref} {...props} />;
});
Button.displayName = 'Button';
export function RefFwd() {
  const first = React.useRef<HTMLButtonElement>(null);
  const link = React.useRef<HTMLButtonElement>(null);
  const [said, setSaid] = React.useState('');
  return (
    <div>
      <Button ref={first} onClick={() => setSaid(link.current?.tagName ?? 'none')}>Say</Button>
      <Button variant="outline" ref={link} onClick={() => setSaid('link')}>Go</Button>
      <button onClick={() => setSaid(first.current?.className ?? 'none')}>First</button>
      <p>{said}</p>
    </div>
  );
}
