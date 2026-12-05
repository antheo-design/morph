import { Fragment, type HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export function Kbd({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cn(
        'inline-flex h-6 min-w-6 items-center justify-center rounded-md border border-zinc-200 border-b-zinc-300 bg-white px-1.5 font-sans text-xs font-medium text-zinc-700 shadow-[0_1px_0_0_rgb(0_0_0/0.08)]',
        className,
      )}
      {...props}
    />
  );
}

const symbols: Record<string, string> = { mod: '⌘', cmd: '⌘', shift: '⇧', alt: '⌥', option: '⌥', ctrl: '⌃', enter: '↵', esc: 'Esc' };

export interface ShortcutProps {
  keys: string;
  label?: string;
}

/** Renders "mod+shift+k" as ⌘ ⇧ K, with an optional action label. */
export function Shortcut({ keys, label }: ShortcutProps) {
  const parts = keys.split('+').map((k) => symbols[k.toLowerCase()] ?? k.toUpperCase());
  return (
    <div className="inline-flex items-center gap-3 text-sm text-zinc-600">
      {label && <span>{label}</span>}
      <span className="inline-flex items-center gap-1">
        {parts.map((part, i) => (
          <Fragment key={i}>
            <Kbd>{part}</Kbd>
          </Fragment>
        ))}
      </span>
    </div>
  );
}
