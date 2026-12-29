import { afterRenderEffect, signal } from '@angular/core';

export interface AwayOptions {
  delay: number;
}

/** Something that is open until a press lands outside of it. */
export function useAway(element: () => HTMLElement | null, options: AwayOptions) {
  const open = signal(false);
  const show = () => open.set(true);
  const close = () => {
    setTimeout(() => open.set(false), options.delay);
  };
  afterRenderEffect((onCleanup) => {
    if (!open()) return;
    const away = (event: MouseEvent) => {
      if (!element()?.contains(event.target as Node)) close();
    };
    document.addEventListener('mousedown', away);
    onCleanup(() => document.removeEventListener('mousedown', away));
  });
  return { open: open.asReadonly(), show, close };
}
