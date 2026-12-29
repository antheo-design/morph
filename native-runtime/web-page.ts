import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { pack, unpack, type Crossed, type Run } from './web-crossing';
import type { PageProps } from './web-part';

/** The page this runs in. It runs in a web view only, where there is one. */
declare const document: { documentElement: { classList: { toggle: (name: string, on: boolean) => unknown }; style: { colorScheme: string } } };

/** The page's end of a web part (web-part.tsx): the props as the app gave them, and the app's light or dark look. */
export function useGiven<Props extends object>({ given, scheme, run }: PageProps): Props {
  const ask = useRef(run);
  useLayoutEffect(() => {
    ask.current = run;
  }, [run]);
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', scheme === 'dark');
    document.documentElement.style.colorScheme = scheme;
  }, [scheme]);

  // a function keeps its identity for as long as the app gives one in its place, so effects do not run again for it
  const [functions] = useState(() => new Map<string, Run>());
  return useMemo(() => {
    const functionAt = (path: string): Run => {
      let own = functions.get(path);
      if (!own) {
        own = async (...args) => unpack(JSON.parse(await ask.current(path, JSON.stringify(args.map((arg) => pack(arg))))) as Crossed);
        functions.set(path, own);
      }
      return own;
    };
    return unpack(JSON.parse(given) as Crossed, functionAt) as Props;
  }, [given, functions]);
}
