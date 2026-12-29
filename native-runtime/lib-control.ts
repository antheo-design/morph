import { use, useEffect, useLayoutEffect, useRef } from 'react';
import { addControl, LabelAround, useLabelOf } from './form-scope';

/** A control a label can press, the one around it or one that names its id; gives the words of that label. */
export function useLabelled(id: string | undefined, press: () => void): string | undefined {
  const around = use(LabelAround);
  const named = useLabelOf(id);
  const latest = useRef(press);
  useLayoutEffect(() => {
    latest.current = press;
  });
  useEffect(() => around?.add(() => latest.current()), [around]);
  useEffect(() => (id ? addControl(id, () => latest.current()) : undefined), [id]);
  return around?.text || named;
}
