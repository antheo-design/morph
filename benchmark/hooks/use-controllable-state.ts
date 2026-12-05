import { useCallback, useRef, useState } from 'react';

type Options<T> = {
  value?: T;
  defaultValue: T;
  onChange?: (value: T) => void;
};

/** State that can be owned by the parent (value + onChange) or by the component itself (defaultValue). */
export function useControllableState<T>({ value, defaultValue, onChange }: Options<T>) {
  const [internal, setInternal] = useState<T>(defaultValue);
  const isControlled = value !== undefined;
  const current = isControlled ? value : internal;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const setValue = useCallback(
    (next: T) => {
      if (!isControlled) setInternal(next);
      onChangeRef.current?.(next);
    },
    [isControlled],
  );

  return [current, setValue] as const;
}
